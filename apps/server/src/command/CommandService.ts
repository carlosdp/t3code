// @effect-diagnostics nodeBuiltinImport:off - Fingerprint hashing uses node:crypto SHA-256.
import * as NodeCrypto from "node:crypto";

import {
  CommandId,
  type CommandObservedThread,
  type CommandProjectHealth,
  type CommandProjectMetric,
  type CommandProjectThreadRef,
  type CommandProjectView,
  CommandServiceError,
  type CommandStateSnapshot,
  type EnvironmentId,
  IsoDateTime,
  MessageId,
  type ModelSelection,
  OrchestratorMcpThreadListResult,
  type ProjectId,
  ThreadId,
  isListedThreadLineage,
} from "@t3tools/contracts";
import { htmlRenderFromToolItem } from "@t3tools/shared/toolOutput";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import type * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import * as CoordinatorService from "../coordinator/CoordinatorService.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as HtmlRender from "../htmlRender/HtmlRender.ts";
import * as ProjectStoreV2 from "../orchestration-v2/ProjectStore.ts";
import * as ProjectionStoreV2 from "../orchestration-v2/ProjectionStore.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as PeerLinks from "../peer/PeerLinks.ts";
import * as PeerMcpClient from "../peer/PeerMcpClient.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import { forkParked } from "../serverActivation.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as CommandStore from "./CommandStore.ts";
import { buildCommandSweepPrompt } from "./commandPrompt.ts";

const OBSERVED_THREAD_TTL_MS = 15 * 60_000;
const PEER_POLL_TIMEOUT = Duration.seconds(5);
const SWEEP_WAIT_TIMEOUT_MS = 10 * 60_000;
const MAX_LOCAL_DETAIL_THREADS = 24;
const MAX_SNIPPET_CHARS = 320;
const DEFAULT_VIEW_HEIGHT = 760;

export interface CommandActivityArtifact {
  readonly kind: "html_render" | "image_attachment";
  readonly title: string;
  readonly attachmentId: string;
}

export interface CommandActivityThread {
  readonly environmentId: string;
  readonly environmentLabel: string;
  readonly source: "local" | "coordinator" | "peer" | "client";
  readonly threadId: string;
  readonly threadTitle: string;
  readonly projectTitle?: string | undefined;
  readonly branch?: string | undefined;
  readonly phase: string;
  readonly modelTitle?: string | undefined;
  readonly snippet?: string | undefined;
  readonly turnCount?: number | undefined;
  readonly recentArtifacts?: ReadonlyArray<CommandActivityArtifact> | undefined;
  readonly updatedAt: string;
}

export interface CommandActivitySnapshot {
  readonly capturedAt: IsoDateTime;
  readonly localEnvironmentId: string;
  readonly localEnvironmentLabel: string;
  readonly machines: ReadonlyArray<{
    readonly environmentId: string;
    readonly label: string;
    readonly source: "local" | "coordinator" | "peer" | "client";
    readonly activeThreadCount: number;
  }>;
  readonly activeThreads: ReadonlyArray<CommandActivityThread>;
  readonly currentProjects: ReadonlyArray<{
    readonly id: string;
    readonly title: string;
    readonly health: CommandProjectHealth;
    readonly statusLabel: string;
    readonly updatedAt: IsoDateTime;
    readonly threadKeys: ReadonlyArray<string>;
  }>;
}

export interface CommandUpsertProjectInput {
  readonly id: string;
  readonly title: string;
  readonly tagline: string;
  readonly health: CommandProjectHealth;
  readonly statusLabel: string;
  readonly accentColor?: string | undefined;
  readonly summary: string;
  readonly metrics: ReadonlyArray<CommandProjectMetric>;
  readonly threads: ReadonlyArray<CommandProjectThreadRef>;
  readonly machineLabels?: ReadonlyArray<string> | undefined;
  readonly html?: string | undefined;
  readonly htmlPath?: string | undefined;
  readonly height?: number | undefined;
  readonly artifactCount?: number | undefined;
  readonly sortOrder?: number | undefined;
  readonly callerThreadId?: ThreadId | undefined;
}

interface ObservedEntry {
  readonly thread: CommandObservedThread;
  readonly receivedAtMs: number;
}

function normalizeProjectSlug(raw: string): string {
  const slug = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  return slug || `project-${NodeCrypto.randomUUID().slice(0, 8)}`;
}

function isTerminalRun(status: string): boolean {
  return (
    status === "completed" ||
    status === "failed" ||
    status === "cancelled" ||
    status === "interrupted" ||
    status === "rolled_back"
  );
}

function compactText(raw: string | undefined, max = MAX_SNIPPET_CHARS): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw.replace(/\s+/g, " ").trim();
  if (!cleaned) return undefined;
  return cleaned.length <= max ? cleaned : `${cleaned.slice(0, max - 1)}…`;
}

function computeActivityFingerprint(
  threads: ReadonlyArray<CommandActivityThread>,
  projectIds: ReadonlyArray<string>,
): string {
  const canonical = [
    ...threads
      .map((t) => `${t.environmentId}:${t.threadId}:${t.phase}:${t.updatedAt}:${t.threadTitle}`)
      .toSorted(),
    "---",
    ...projectIds.toSorted(),
  ].join("\n");
  return NodeCrypto.createHash("sha256").update(canonical).digest("hex").slice(0, 24);
}

export class CommandService extends Context.Service<
  CommandService,
  {
    readonly start: () => Effect.Effect<void, never, Scope.Scope>;
    readonly getState: Effect.Effect<CommandStateSnapshot, CommandServiceError>;
    readonly subscribe: Stream.Stream<CommandStateSnapshot, CommandServiceError>;
    readonly collectActivitySnapshot: Effect.Effect<CommandActivitySnapshot, CommandServiceError>;
    readonly ensureThread: Effect.Effect<
      { readonly threadId: ThreadId; readonly projectId: ProjectId },
      CommandServiceError
    >;
    readonly refreshNow: (input?: {
      readonly force?: boolean | undefined;
      readonly observedThreads?: ReadonlyArray<CommandObservedThread> | undefined;
    }) => Effect.Effect<CommandStateSnapshot, CommandServiceError>;
    readonly resetThread: Effect.Effect<CommandStateSnapshot, CommandServiceError>;
    readonly upsertProject: (
      input: CommandUpsertProjectInput,
    ) => Effect.Effect<CommandProjectView, CommandServiceError>;
    readonly deleteProject: (
      projectViewId: string,
    ) => Effect.Effect<CommandStateSnapshot, CommandServiceError>;
    readonly syncObservedThreads: (
      threads: ReadonlyArray<CommandObservedThread>,
    ) => Effect.Effect<void, CommandServiceError>;
  }
>()("t3/command/CommandService") {}

const make = Effect.gen(function* () {
  const store = yield* CommandStore.CommandStore;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const serverEnvironment = yield* ServerEnvironment.ServerEnvironment;
  const projectionStore = yield* ProjectionStoreV2.ProjectionStoreV2;
  const projectStore = yield* ProjectStoreV2.ProjectStoreV2;
  const threadLaunch = yield* ThreadLaunchService.ThreadLaunchService;
  const threadManagement = yield* ThreadManagementService.ThreadManagementService;
  const managedProjects = yield* ManagedProjectFolders.ManagedProjectFolders;
  const htmlRender = yield* HtmlRender.HtmlRender;
  const scheduler = yield* Scheduler.Scheduler;
  const coordinatorOpt = yield* Effect.serviceOption(CoordinatorService.CoordinatorService);
  const peerLinksOpt = yield* Effect.serviceOption(PeerLinks.PeerLinks);
  const peerMcpClientOpt = yield* Effect.serviceOption(PeerMcpClient.PeerMcpClient);

  const hub = yield* PubSub.sliding<CommandStateSnapshot>(32);
  const statusRef = yield* Ref.make<"idle" | "refreshing" | "error">("idle");
  const observedRef = yield* Ref.make(new Map<string, ObservedEntry>());
  const lastCountsRef = yield* Ref.make({ activeThreadCount: 0, connectedMachineCount: 1 });
  const activeSweepFiberRef = yield* Ref.make<Fiber.Fiber<void, never> | null>(null);
  const sweepPermit = yield* Semaphore.make(1);

  const nowIso = Effect.map(DateTime.now, (dt) => IsoDateTime.make(DateTime.formatIso(dt)));

  const readSettingsSafe = (operation: CommandServiceError["operation"]) =>
    serverSettings.getSettings.pipe(
      Effect.mapError((cause) => new CommandServiceError({ operation, cause })),
    );

  const collectLocalThreads = Effect.fn("CommandService.collectLocalThreads")(function* (
    localEnvId: EnvironmentId,
    localLabel: string,
  ) {
    const nowMs = yield* Clock.currentTimeMillis;
    const [activeEntries, projects] = yield* Effect.all([
      projectionStore.listActiveThreads().pipe(Effect.orElseSucceed(() => [])),
      projectStore.list().pipe(Effect.orElseSucceed(() => [])),
    ]);
    const projectTitles = new Map(projects.map((p) => [p.projectId, p.title]));

    const listed = activeEntries.filter((entry) => {
      if (!isListedThreadLineage(entry.lineage)) return false;
      if (entry.settledOverride === "settled") return false;
      if (entry.settledAt !== null && entry.settledOverride !== "active") return false;
      if (entry.snoozedUntil !== null && entry.snoozedUntil !== undefined) {
        if (DateTime.toEpochMillis(entry.snoozedUntil) > nowMs) {
          return false;
        }
      }
      return true;
    });

    const sorted = listed
      .toSorted((a, b) => DateTime.toEpochMillis(b.updatedAt) - DateTime.toEpochMillis(a.updatedAt))
      .slice(0, MAX_LOCAL_DETAIL_THREADS);

    const results: Array<CommandActivityThread> = [];
    for (const entry of sorted) {
      const projOpt = yield* projectionStore.getThreadProjection(entry.id).pipe(Effect.option);
      const proj = Option.isSome(projOpt) ? projOpt.value : null;
      const latestRun = proj?.runs.at(-1);
      const pendingRequest = proj?.runtimeRequests.find((r) => r.status === "pending");
      let phase = "idle";
      if (pendingRequest) {
        phase = pendingRequest.kind === "user_input" ? "waiting_for_input" : "waiting_for_approval";
      } else if (latestRun) {
        if (
          latestRun.status === "running" ||
          latestRun.status === "starting" ||
          latestRun.status === "preparing"
        ) {
          phase = "running";
        } else if (latestRun.status === "waiting" || latestRun.status === "queued") {
          phase = "waiting";
        } else if (latestRun.status === "failed") {
          phase = "failed";
        } else if (latestRun.status === "completed") {
          phase = "active";
        }
      }

      const recentArtifacts: Array<CommandActivityArtifact> = [];
      let snippet: string | undefined;
      if (proj) {
        for (let i = proj.turnItems.length - 1; i >= 0; i -= 1) {
          const item = proj.turnItems[i];
          if (!item) continue;
          if (!snippet && item.type === "assistant_message" && item.text.trim().length > 0) {
            snippet = compactText(item.text);
          }
          if (item.type === "dynamic_tool" && recentArtifacts.length < 4) {
            const render = htmlRenderFromToolItem(item);
            if (render) {
              recentArtifacts.push({
                kind: "html_render",
                title: render.title,
                attachmentId: render.attachmentId,
              });
            }
          }
          if (snippet && recentArtifacts.length >= 4) break;
        }
        if (!snippet) {
          const lastMsg = proj.messages.at(-1);
          if (lastMsg) {
            snippet = compactText(lastMsg.text);
          }
        }
        for (let i = proj.messages.length - 1; i >= 0 && recentArtifacts.length < 4; i -= 1) {
          const msg = proj.messages[i];
          if (!msg) continue;
          for (const att of msg.attachments) {
            if (att.type === "image" && recentArtifacts.length < 4) {
              recentArtifacts.push({
                kind: "image_attachment",
                title: att.name,
                attachmentId: att.id,
              });
            }
          }
        }
      }

      results.push({
        environmentId: localEnvId,
        environmentLabel: localLabel,
        source: "local",
        threadId: entry.id,
        threadTitle: entry.title,
        projectTitle: projectTitles.get(entry.projectId),
        branch: proj?.thread.branch ?? undefined,
        phase,
        modelTitle: proj?.thread.modelSelection.model,
        snippet,
        turnCount: proj?.runs.length ?? 0,
        ...(recentArtifacts.length > 0 ? { recentArtifacts } : {}),
        updatedAt: DateTime.formatIso(entry.updatedAt),
      });
    }
    return results;
  });

  const collectCoordinatorThreads = Effect.fn("CommandService.collectCoordinatorThreads")(
    function* (localEnvId: EnvironmentId) {
      if (Option.isNone(coordinatorOpt)) return [] as ReadonlyArray<CommandActivityThread>;
      const snapOpt = yield* coordinatorOpt.value
        .getWidgetSnapshot({ refreshLimits: false })
        .pipe(Effect.option);
      if (Option.isNone(snapOpt)) return [] as ReadonlyArray<CommandActivityThread>;
      const memberLabels = new Map(snapOpt.value.members.map((m) => [m.environmentId, m.label]));
      const threads: Array<CommandActivityThread> = [];
      for (const act of snapOpt.value.activities) {
        if (act.environmentId === localEnvId) continue;
        if (act.phase === "stale") continue;
        threads.push({
          environmentId: act.environmentId,
          environmentLabel: memberLabels.get(act.environmentId) ?? act.environmentId,
          source: "coordinator",
          threadId: act.threadId,
          threadTitle: act.threadTitle,
          projectTitle: act.projectTitle,
          phase: act.phase,
          modelTitle: act.modelTitle,
          snippet: compactText(act.detail ?? act.headline),
          updatedAt: act.updatedAt,
        });
      }
      return threads;
    },
  );

  const collectPeerThreads = Effect.fn("CommandService.collectPeerThreads")(function* () {
    if (Option.isNone(peerLinksOpt) || Option.isNone(peerMcpClientOpt)) {
      return [] as ReadonlyArray<CommandActivityThread>;
    }
    const enabled = yield* peerLinksOpt.value.enabled.pipe(Effect.orElseSucceed(() => false));
    if (!enabled) return [] as ReadonlyArray<CommandActivityThread>;
    const links = yield* peerLinksOpt.value.names.pipe(Effect.orElseSucceed(() => []));
    if (links.length === 0) return [] as ReadonlyArray<CommandActivityThread>;

    const perPeer = yield* Effect.forEach(
      links,
      (link) =>
        peerMcpClientOpt.value
          .call({
            environmentId: link.environmentId,
            tool: "t3_thread_list",
            arguments: { allProjects: true, settled: false, includeSubagents: false, limit: 30 },
            limits: { runtimeMode: "approval-required", interactionMode: "default" },
            success: OrchestratorMcpThreadListResult,
          })
          .pipe(
            Effect.timeout(PEER_POLL_TIMEOUT),
            Effect.map((res): ReadonlyArray<CommandActivityThread> =>
              res.threads
                .filter((t) => !t.settled && !t.snoozed)
                .map((t) => ({
                  environmentId: link.environmentId,
                  environmentLabel: link.label,
                  source: "peer",
                  threadId: t.threadId,
                  threadTitle: t.title,
                  phase: t.status,
                  modelTitle: t.model,
                  updatedAt: t.updatedAt,
                })),
            ),
            Effect.orElseSucceed(() => [] as ReadonlyArray<CommandActivityThread>),
          ),
      { concurrency: 4 },
    );
    return perPeer.flat();
  });

  const collectClientObservedThreads = Effect.fn("CommandService.collectClientObservedThreads")(
    function* (localEnvId: EnvironmentId) {
      const nowMs = yield* Clock.currentTimeMillis;
      const current = yield* Ref.get(observedRef);
      const alive = new Map<string, ObservedEntry>();
      const threads: Array<CommandActivityThread> = [];
      for (const [key, entry] of current) {
        if (nowMs - entry.receivedAtMs <= OBSERVED_THREAD_TTL_MS) {
          alive.set(key, entry);
          if (entry.thread.environmentId !== localEnvId) {
            threads.push({
              environmentId: entry.thread.environmentId,
              environmentLabel: entry.thread.environmentLabel,
              source: "client",
              threadId: entry.thread.threadId,
              threadTitle: entry.thread.threadTitle,
              projectTitle: entry.thread.projectTitle,
              branch: entry.thread.branch,
              phase: entry.thread.phase,
              modelTitle: entry.thread.modelTitle,
              snippet: compactText(entry.thread.headline),
              updatedAt: entry.thread.updatedAt,
            });
          }
        }
      }
      if (alive.size !== current.size) {
        yield* Ref.set(observedRef, alive);
      }
      return threads;
    },
  );

  const collectActivitySnapshot: Effect.Effect<CommandActivitySnapshot, CommandServiceError> =
    Effect.gen(function* () {
      const descriptor = yield* serverEnvironment.getDescriptor;
      const localEnvId = descriptor.environmentId;
      const localLabel = descriptor.label;

      const [localThreads, coordThreads, peerThreads, clientThreads, currentProjects] =
        yield* Effect.all([
          collectLocalThreads(localEnvId, localLabel),
          collectCoordinatorThreads(localEnvId),
          collectPeerThreads(),
          collectClientObservedThreads(localEnvId),
          store.listProjects.pipe(
            Effect.mapError((cause) => new CommandServiceError({ operation: "get-state", cause })),
          ),
        ]);

      // Deduplicate by environmentId:threadId (prefer local > peer > coordinator > client).
      const byKey = new Map<string, CommandActivityThread>();
      for (const thread of [...clientThreads, ...coordThreads, ...peerThreads, ...localThreads]) {
        byKey.set(`${thread.environmentId}:${thread.threadId}`, thread);
      }
      const activeThreads = [...byKey.values()].toSorted((a, b) =>
        b.updatedAt.localeCompare(a.updatedAt),
      );

      const machinesMap = new Map<
        string,
        {
          readonly environmentId: string;
          readonly label: string;
          readonly source: "local" | "coordinator" | "peer" | "client";
          activeThreadCount: number;
        }
      >();
      machinesMap.set(localEnvId, {
        environmentId: localEnvId,
        label: localLabel,
        source: "local",
        activeThreadCount: 0,
      });
      for (const thread of activeThreads) {
        const existing = machinesMap.get(thread.environmentId);
        if (existing) {
          existing.activeThreadCount += 1;
        } else {
          machinesMap.set(thread.environmentId, {
            environmentId: thread.environmentId,
            label: thread.environmentLabel,
            source: thread.source,
            activeThreadCount: 1,
          });
        }
      }

      const machines = [...machinesMap.values()];
      yield* Ref.set(lastCountsRef, {
        activeThreadCount: activeThreads.length,
        connectedMachineCount: machines.length,
      });

      const capturedAt = yield* nowIso;
      return {
        capturedAt,
        localEnvironmentId: localEnvId,
        localEnvironmentLabel: localLabel,
        machines,
        activeThreads,
        currentProjects: currentProjects.map((p) => ({
          id: p.id,
          title: p.title,
          health: p.health,
          statusLabel: p.statusLabel,
          updatedAt: p.updatedAt,
          threadKeys: p.threads.map((t) => `${t.environmentId}:${t.threadId}`),
        })),
      };
    }).pipe(Effect.withSpan("CommandService.collectActivitySnapshot"));

  const buildSnapshot = Effect.fn("CommandService.buildSnapshot")(function* (
    operation: CommandServiceError["operation"],
  ): Effect.fn.Return<CommandStateSnapshot, CommandServiceError> {
    const [settings, persisted, projects, runtimeStatus, counts] = yield* Effect.all([
      readSettingsSafe(operation),
      store.getState.pipe(
        Effect.mapError((cause) => new CommandServiceError({ operation, cause })),
      ),
      store.listProjects.pipe(
        Effect.mapError((cause) => new CommandServiceError({ operation, cause })),
      ),
      Ref.get(statusRef),
      Ref.get(lastCountsRef),
    ]);

    const status =
      runtimeStatus === "refreshing"
        ? "refreshing"
        : persisted.lastError !== null
          ? "error"
          : "idle";

    let nextRefreshAt: IsoDateTime | null = null;
    if (settings.commandEnabled && settings.commandModelSelection !== null) {
      const intervalMs = settings.commandRefreshIntervalMinutes * 60_000;
      const anchorIso = persisted.lastCheckedAt ?? persisted.lastRefreshedAt;
      const nowMs = yield* Clock.currentTimeMillis;
      const anchorMs = anchorIso ? Date.parse(anchorIso) : nowMs;
      const targetMs = Number.isNaN(anchorMs) ? nowMs + intervalMs : anchorMs + intervalMs;
      nextRefreshAt = IsoDateTime.make(
        DateTime.formatIso(DateTime.makeUnsafe(Math.max(nowMs, targetMs))),
      );
    }

    return {
      enabled: settings.commandEnabled,
      modelSelection: settings.commandModelSelection,
      refreshIntervalMinutes: settings.commandRefreshIntervalMinutes,
      instructions: settings.commandInstructions,
      threadId: persisted.threadId,
      projectId: persisted.projectId,
      status,
      lastCheckedAt: persisted.lastCheckedAt,
      lastRefreshedAt: persisted.lastRefreshedAt,
      nextRefreshAt,
      lastError: persisted.lastError,
      activeThreadCount: counts.activeThreadCount,
      connectedMachineCount: counts.connectedMachineCount,
      projects,
    };
  });

  const publishSnapshot = Effect.fnUntraced(function* () {
    const snapshot = yield* buildSnapshot("get-state").pipe(Effect.option);
    if (Option.isSome(snapshot)) {
      yield* PubSub.publish(hub, snapshot.value);
    }
  });

  const resolveHostProjectId = Effect.fn("CommandService.resolveHostProjectId")(function* (
    preferred: ProjectId | null,
    operation: CommandServiceError["operation"],
  ): Effect.fn.Return<ProjectId, CommandServiceError> {
    if (preferred !== null) {
      const existing = yield* projectStore
        .get(preferred)
        .pipe(Effect.orElseSucceed(() => Option.none()));
      if (Option.isSome(existing)) return existing.value.projectId;
    }
    const scratch = yield* managedProjects.ensureScratchProject.pipe(Effect.option);
    if (Option.isSome(scratch)) return scratch.value.projectId;

    const allProjects = yield* projectStore
      .list()
      .pipe(Effect.mapError((cause) => new CommandServiceError({ operation, cause })));
    const fallback = allProjects[0];
    if (fallback) return fallback.projectId;

    return yield* new CommandServiceError({
      operation,
      reason: "Add a project first before starting the Command thread.",
    });
  });

  const resolveModelForThread = Effect.fn("CommandService.resolveModelForThread")(function* (
    operation: CommandServiceError["operation"],
    requireConfigured: boolean,
  ): Effect.fn.Return<ModelSelection, CommandServiceError> {
    const settings = yield* readSettingsSafe(operation);
    if (settings.commandModelSelection !== null) {
      return settings.commandModelSelection;
    }
    if (requireConfigured) {
      return yield* new CommandServiceError({
        operation,
        reason: "Choose a Command agent, model, and reasoning level in Settings before refreshing.",
      });
    }
    if (settings.defaultModelSelection !== null) {
      return settings.defaultModelSelection;
    }
    return settings.textGenerationModelSelection;
  });

  const ensureThreadInternal = Effect.fn("CommandService.ensureThreadInternal")(function* (input: {
    readonly operation: CommandServiceError["operation"];
    readonly requireConfiguredModel: boolean;
    readonly initialPrompt?: string | undefined;
  }): Effect.fn.Return<
    {
      readonly threadId: ThreadId;
      readonly projectId: ProjectId;
      readonly createdWithPrompt: boolean;
    },
    CommandServiceError
  > {
    const persisted = yield* store.getState.pipe(
      Effect.mapError((cause) => new CommandServiceError({ operation: input.operation, cause })),
    );

    if (persisted.threadId !== null && persisted.projectId !== null) {
      const existing = yield* projectionStore
        .getThread(persisted.threadId)
        .pipe(Effect.orElseSucceed(() => undefined));
      if (existing && existing.deletedAt === null && existing.archivedAt === null) {
        return {
          threadId: persisted.threadId,
          projectId: persisted.projectId,
          createdWithPrompt: false,
        };
      }
    }

    const modelSelection = yield* resolveModelForThread(
      input.operation,
      input.requireConfiguredModel,
    );
    const projectId = yield* resolveHostProjectId(persisted.projectId, input.operation);
    const threadId = ThreadId.make(NodeCrypto.randomUUID());
    const commandId = CommandId.make(`command-thread-create:${threadId}`);

    const launched = yield* threadLaunch
      .launch({
        commandId,
        threadId,
        projectId,
        title: "Command",
        titleRenamed: true,
        generateTitle: false,
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        workspaceStrategy: { type: "root" },
        commandMonitor: true,
        createdBy: "system",
        creationSource: "server",
        ...(input.initialPrompt
          ? {
              initialMessage: {
                messageId: MessageId.make(NodeCrypto.randomUUID()),
                text: input.initialPrompt,
                attachments: [],
              },
            }
          : {}),
      })
      .pipe(
        Effect.mapError(
          (cause) =>
            new CommandServiceError({
              operation: input.operation,
              reason: "Failed to start the persistent Command thread.",
              cause,
            }),
        ),
      );

    yield* store
      .saveState({
        ...persisted,
        threadId: launched.threadId,
        projectId,
        lastError: null,
      })
      .pipe(
        Effect.mapError((cause) => new CommandServiceError({ operation: input.operation, cause })),
      );

    yield* publishSnapshot();
    return {
      threadId: launched.threadId,
      projectId,
      createdWithPrompt: input.initialPrompt !== undefined,
    };
  });

  const runSweep = Effect.fn("CommandService.runSweep")(function* (input: {
    readonly reason: "scheduled" | "manual";
    readonly force: boolean;
  }): Effect.fn.Return<CommandStateSnapshot, CommandServiceError> {
    const settings = yield* readSettingsSafe("refresh");
    const configuredModelSelection = settings.commandModelSelection;
    if (configuredModelSelection === null) {
      if (input.reason === "scheduled") {
        return yield* buildSnapshot("refresh");
      }
      return yield* new CommandServiceError({
        operation: "refresh",
        reason: "Choose a Command agent, model, and reasoning level in Settings first.",
      });
    }

    const acquired = yield* sweepPermit.withPermitsIfAvailable(1)(
      Effect.gen(function* () {
        const snapshot = yield* collectActivitySnapshot;
        const persisted = yield* store.getState.pipe(
          Effect.mapError((cause) => new CommandServiceError({ operation: "refresh", cause })),
        );
        const now = yield* nowIso;
        const fingerprint = computeActivityFingerprint(
          snapshot.activeThreads,
          snapshot.currentProjects.map((p) => p.id),
        );

        // Skip redundant scheduled turns when active thread state has not changed.
        if (
          !input.force &&
          input.reason === "scheduled" &&
          persisted.lastFingerprint === fingerprint &&
          (snapshot.activeThreads.length > 0 || snapshot.currentProjects.length === 0)
        ) {
          yield* store
            .saveState({ ...persisted, lastCheckedAt: now })
            .pipe(
              Effect.mapError((cause) => new CommandServiceError({ operation: "refresh", cause })),
            );
          yield* publishSnapshot();
          return;
        }

        // If zero active threads remain anywhere and views are already empty, mark checked and skip.
        if (
          !input.force &&
          snapshot.activeThreads.length === 0 &&
          snapshot.currentProjects.length === 0
        ) {
          yield* store
            .saveState({
              ...persisted,
              lastCheckedAt: now,
              lastRefreshedAt: now,
              lastFingerprint: fingerprint,
              lastError: null,
            })
            .pipe(
              Effect.mapError((cause) => new CommandServiceError({ operation: "refresh", cause })),
            );
          yield* publishSnapshot();
          return;
        }

        yield* Ref.set(statusRef, "refreshing");
        yield* store
          .saveState({ ...persisted, lastCheckedAt: now, lastError: null })
          .pipe(
            Effect.mapError((cause) => new CommandServiceError({ operation: "refresh", cause })),
          );
        yield* publishSnapshot();

        const isInitialSweep = persisted.threadId === null;
        const prompt = buildCommandSweepPrompt({
          isInitialSweep,
          reason: input.reason,
          customInstructions: settings.commandInstructions,
          activeThreadCount: snapshot.activeThreads.length,
          connectedMachineCount: snapshot.machines.length,
          existingProjectIds: snapshot.currentProjects.map((p) => p.id),
        });

        const ensured = yield* ensureThreadInternal({
          operation: "refresh",
          requireConfiguredModel: true,
          initialPrompt: isInitialSweep ? prompt : undefined,
        }).pipe(
          Effect.tapError((error) =>
            Effect.all(
              [
                Ref.set(statusRef, "error"),
                store
                  .saveState({ ...persisted, lastCheckedAt: now, lastError: error.message })
                  .pipe(Effect.ignore),
                publishSnapshot(),
              ],
              { discard: true },
            ),
          ),
        );

        if (!ensured.createdWithPrompt) {
          yield* threadManagement
            .sendToThread({
              projectId: ensured.projectId,
              commandId: CommandId.make(`command-sweep:${NodeCrypto.randomUUID()}`),
              threadId: ensured.threadId,
              messageId: MessageId.make(NodeCrypto.randomUUID()),
              text: prompt,
              attachments: [],
              modelSelection: configuredModelSelection,
              mode: "queue",
              createdBy: "system",
              creationSource: "server",
            })
            .pipe(
              Effect.mapError(
                (cause) =>
                  new CommandServiceError({
                    operation: "refresh",
                    reason: "Failed to queue sweep on the Command thread.",
                    cause,
                  }),
              ),
              Effect.tapError((error) =>
                Effect.all(
                  [
                    Ref.set(statusRef, "error"),
                    store
                      .saveState({
                        ...persisted,
                        threadId: ensured.threadId,
                        projectId: ensured.projectId,
                        lastCheckedAt: now,
                        lastError: error.message,
                      })
                      .pipe(Effect.ignore),
                    publishSnapshot(),
                  ],
                  { discard: true },
                ),
              ),
            );
        }

        // Wait for the Command agent turn asynchronously so RPC callers return promptly.
        const finishWatcher = threadManagement
          .waitForThread({
            projectId: ensured.projectId,
            threadId: ensured.threadId,
            timeoutMs: SWEEP_WAIT_TIMEOUT_MS,
          })
          .pipe(
            Effect.flatMap((result) =>
              Effect.gen(function* () {
                const finishedAt = yield* nowIso;
                const latestState = yield* store.getState.pipe(
                  Effect.orElseSucceed(() => persisted),
                );
                const latestProjects = yield* store.listProjects.pipe(
                  Effect.orElseSucceed(() => []),
                );
                const runStatus = result.run?.status;
                const failed =
                  runStatus !== undefined && isTerminalRun(runStatus) && runStatus !== "completed";
                yield* Ref.set(statusRef, failed ? "error" : "idle");
                yield* store
                  .saveState({
                    ...latestState,
                    lastCheckedAt: finishedAt,
                    lastRefreshedAt: failed ? latestState.lastRefreshedAt : finishedAt,
                    lastFingerprint: failed
                      ? latestState.lastFingerprint
                      : computeActivityFingerprint(
                          snapshot.activeThreads,
                          latestProjects.map((p) => p.id),
                        ),
                    lastError: failed ? `Command sweep ended with status '${runStatus}'.` : null,
                  })
                  .pipe(Effect.ignore);
                yield* publishSnapshot();
              }),
            ),
            Effect.catchCause((cause) =>
              Cause.hasInterruptsOnly(cause)
                ? Ref.set(statusRef, "idle")
                : Effect.gen(function* () {
                    const finishedAt = yield* nowIso;
                    const latestState = yield* store.getState.pipe(
                      Effect.orElseSucceed(() => persisted),
                    );
                    yield* Ref.set(statusRef, "error");
                    yield* store
                      .saveState({
                        ...latestState,
                        lastCheckedAt: finishedAt,
                        lastError: "Command sweep failed while waiting for the agent turn.",
                      })
                      .pipe(Effect.ignore);
                    yield* publishSnapshot();
                  }),
            ),
            Effect.ensuring(Ref.set(activeSweepFiberRef, null)),
          );

        const prevFiber = yield* Ref.get(activeSweepFiberRef);
        if (prevFiber) {
          yield* Effect.forkDetach(Fiber.interrupt(prevFiber));
        }
        const fiber = yield* Effect.forkDetach(finishWatcher);
        yield* Ref.set(activeSweepFiberRef, fiber);
      }),
    );

    if (Option.isNone(acquired) && input.reason === "manual") {
      // Sweep is already in progress; return current live snapshot.
      return yield* buildSnapshot("refresh");
    }
    return yield* buildSnapshot("refresh");
  });

  const getState = Effect.gen(function* () {
    // Keep counts fresh cheaply using local active threads if none recorded yet.
    const counts = yield* Ref.get(lastCountsRef);
    if (counts.activeThreadCount === 0) {
      yield* collectActivitySnapshot.pipe(Effect.ignore);
    }
    return yield* buildSnapshot("get-state");
  }).pipe(Effect.withSpan("CommandService.getState"));

  const subscribe: Stream.Stream<CommandStateSnapshot, CommandServiceError> = Stream.unwrap(
    Effect.gen(function* () {
      const sub = yield* PubSub.subscribe(hub);
      const initial = yield* getState;
      return Stream.concat(Stream.make(initial), Stream.fromSubscription(sub));
    }),
  );

  const ensureThread = Effect.gen(function* () {
    const ensured = yield* ensureThreadInternal({
      operation: "ensure-thread",
      requireConfiguredModel: false,
    });
    return { threadId: ensured.threadId, projectId: ensured.projectId };
  }).pipe(Effect.withSpan("CommandService.ensureThread"));

  const refreshNow: CommandService["Service"]["refreshNow"] = Effect.fn(
    "CommandService.refreshNow",
  )(function* (input) {
    if (input?.observedThreads && input.observedThreads.length > 0) {
      yield* syncObservedThreads(input.observedThreads);
    }
    return yield* runSweep({ reason: "manual", force: input?.force ?? true });
  });

  const resetThread = Effect.gen(function* () {
    const prevFiber = yield* Ref.get(activeSweepFiberRef);
    if (prevFiber) {
      yield* Effect.forkDetach(Fiber.interrupt(prevFiber));
      yield* Ref.set(activeSweepFiberRef, null);
    }
    yield* Ref.set(statusRef, "idle");
    const persisted = yield* store.getState.pipe(
      Effect.mapError((cause) => new CommandServiceError({ operation: "reset-thread", cause })),
    );
    yield* store
      .saveState({
        ...persisted,
        threadId: null,
        lastFingerprint: null,
        lastError: null,
      })
      .pipe(
        Effect.mapError((cause) => new CommandServiceError({ operation: "reset-thread", cause })),
      );
    yield* publishSnapshot();
    return yield* buildSnapshot("reset-thread");
  }).pipe(Effect.withSpan("CommandService.resetThread"));

  const upsertProject: CommandService["Service"]["upsertProject"] = Effect.fn(
    "CommandService.upsertProject",
  )(function* (input) {
    const id = normalizeProjectSlug(input.id);
    const now = yield* nowIso;
    const existingList = yield* store.listProjects.pipe(
      Effect.mapError((cause) => new CommandServiceError({ operation: "upsert-project", cause })),
    );
    const existing = existingList.find((p) => p.id === id);

    let htmlAttachmentId: string | null = existing?.htmlAttachmentId ?? null;
    let htmlHeight: number | undefined = existing?.htmlHeight;
    let htmlHeights = existing?.htmlHeights;

    if (input.html !== undefined || input.htmlPath !== undefined) {
      const persisted = yield* store.getState.pipe(
        Effect.mapError((cause) => new CommandServiceError({ operation: "upsert-project", cause })),
      );
      const attachmentThreadId =
        input.callerThreadId ?? persisted.threadId ?? ThreadId.make("command-views");
      const source: HtmlRender.HtmlRenderSource =
        input.htmlPath !== undefined ? { path: input.htmlPath } : { html: input.html ?? "" };
      const published = yield* htmlRender
        .publish({
          ...source,
          threadId: attachmentThreadId,
          title: input.title,
          height: input.height ?? DEFAULT_VIEW_HEIGHT,
        })
        .pipe(
          Effect.mapError(
            (cause) =>
              new CommandServiceError({
                operation: "upsert-project",
                reason: cause.message,
                cause,
              }),
          ),
        );
      htmlAttachmentId = published.attachmentId;
      htmlHeight = published.height;
      htmlHeights = published.heights;
    }

    const derivedMachines =
      input.machineLabels && input.machineLabels.length > 0
        ? [...new Set(input.machineLabels.map((m) => m.trim()).filter(Boolean))]
        : [...new Set(input.threads.map((t) => t.environmentLabel.trim()).filter(Boolean))];

    const view: CommandProjectView = {
      id,
      title: input.title.trim() || id,
      tagline: input.tagline.trim(),
      health: input.health,
      statusLabel: input.statusLabel.trim() || input.health.replaceAll("_", " "),
      ...(input.accentColor ? { accentColor: input.accentColor.trim() } : {}),
      summary: input.summary.trim(),
      metrics: input.metrics.slice(0, 8),
      threads: input.threads,
      machineLabels: derivedMachines,
      htmlAttachmentId,
      ...(htmlHeight === undefined ? {} : { htmlHeight }),
      ...(htmlHeights === undefined ? {} : { htmlHeights }),
      artifactCount: input.artifactCount ?? existing?.artifactCount ?? 0,
      sortOrder: input.sortOrder ?? existing?.sortOrder ?? existingList.length,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };

    yield* store
      .upsertProject(view)
      .pipe(
        Effect.mapError((cause) => new CommandServiceError({ operation: "upsert-project", cause })),
      );
    yield* publishSnapshot();
    return view;
  });

  const deleteProject: CommandService["Service"]["deleteProject"] = Effect.fn(
    "CommandService.deleteProject",
  )(function* (projectViewId) {
    yield* store
      .deleteProject(projectViewId)
      .pipe(
        Effect.mapError((cause) => new CommandServiceError({ operation: "delete-project", cause })),
      );
    yield* publishSnapshot();
    return yield* buildSnapshot("delete-project");
  });

  const syncObservedThreads: CommandService["Service"]["syncObservedThreads"] = Effect.fn(
    "CommandService.syncObservedThreads",
  )(function* (threads) {
    const nowMs = yield* Clock.currentTimeMillis;
    yield* Ref.update(observedRef, (current) => {
      const next = new Map(current);
      // Drop stale entries and replace by observed environment.
      const seenEnvs = new Set(threads.map((t) => t.environmentId));
      for (const [key, entry] of next) {
        if (
          nowMs - entry.receivedAtMs > OBSERVED_THREAD_TTL_MS ||
          seenEnvs.has(entry.thread.environmentId)
        ) {
          next.delete(key);
        }
      }
      for (const thread of threads) {
        next.set(`${thread.environmentId}:${thread.threadId}`, {
          thread,
          receivedAtMs: nowMs,
        });
      }
      return next;
    });
  });

  const runDueScheduledSweep = Effect.gen(function* () {
    const settings = yield* serverSettings.getSettings.pipe(Effect.option);
    if (Option.isNone(settings)) return;
    if (!settings.value.commandEnabled || settings.value.commandModelSelection === null) return;
    const status = yield* Ref.get(statusRef);
    if (status === "refreshing") return;
    const persisted = yield* store.getState.pipe(Effect.option);
    if (Option.isNone(persisted)) return;
    const nowMs = yield* Clock.currentTimeMillis;
    const intervalMs = settings.value.commandRefreshIntervalMinutes * 60_000;
    const anchorIso = persisted.value.lastCheckedAt ?? persisted.value.lastRefreshedAt;
    const anchorMs = anchorIso ? Date.parse(anchorIso) : 0;
    if (!Number.isNaN(anchorMs) && nowMs - anchorMs < intervalMs) return;
    yield* runSweep({ reason: "scheduled", force: false }).pipe(Effect.ignore);
  });

  const start = Effect.fn("CommandService.start")(function* () {
    yield* scheduler.register("command-monitor", runDueScheduledSweep);
    const settingsChanges = yield* serverSettings.subscribeChanges;
    yield* forkParked(Stream.runForEach(settingsChanges, () => publishSnapshot()));
  });

  return CommandService.of({
    start,
    getState,
    subscribe,
    collectActivitySnapshot,
    ensureThread,
    refreshNow,
    resetThread,
    upsertProject,
    deleteProject,
    syncObservedThreads,
  });
});

export const layer = Layer.effect(CommandService, make);
