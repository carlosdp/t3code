import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, expect, it } from "@effect/vitest";
import {
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  EventId,
  IsoDateTime,
  ORCHESTRATION_PROTOCOL_VERSION,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  type CommandObservedThread,
  type ExecutionEnvironmentDescriptor,
  type ServerSettings,
} from "@t3tools/contracts";
import * as McpProviderSessions from "@t3tools/provider-core/server/McpProviderSessions";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";

import { resolveAttachmentPathById } from "../attachmentStore.ts";
import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as HtmlRender from "../htmlRender/HtmlRender.ts";
import * as ProjectStoreV2 from "../orchestration-v2/ProjectStore.ts";
import * as ProjectionStoreV2 from "../orchestration-v2/ProjectionStore.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ThreadViewers from "../orchestration-v2/ThreadViewers.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as PreviewBrowser from "../preview/PreviewBrowser.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import * as ServerSettingsModule from "../serverSettings.ts";
import * as CommandService from "./CommandService.ts";
import * as CommandStore from "./CommandStore.ts";

const LOCAL_ENV_ID = EnvironmentId.make("env-local-test");
const LOCAL_PROJECT_ID = ProjectId.make("project-wade-local");

const TEST_DESCRIPTOR: ExecutionEnvironmentDescriptor = {
  environmentId: LOCAL_ENV_ID,
  label: "Mac Studio",
  platform: { os: "darwin", arch: "arm64" },
  serverVersion: "0.0.0-test",
  capabilities: { repositoryIdentity: true },
  orchestrationProtocolVersion: ORCHESTRATION_PROTOCOL_VERSION,
};

function makeCommandTestLayer(initialSettings: Partial<ServerSettings> = {}) {
  const settingsValue: ServerSettings = {
    ...DEFAULT_SERVER_SETTINGS,
    ...initialSettings,
  };

  const serverConfigLayer = ServerConfig.layerTest(process.cwd(), { prefix: "t3-command-test-" });
  const sqliteLayer = SqlitePersistence.layerMemory;

  const htmlRenderLayer = HtmlRender.layer.pipe(
    Layer.provideMerge(ThreadViewers.layer),
    Layer.provide(
      Layer.succeed(
        PreviewBrowser.PreviewBrowser,
        PreviewBrowser.PreviewBrowser.of({
          executable: Effect.die("No headless browser in unit test"),
          installed: Effect.succeedNone,
        }),
      ),
    ),
    Layer.provideMerge(McpProviderSessions.layer),
    Layer.provideMerge(serverConfigLayer),
    Layer.provideMerge(NodeServices.layer),
  );

  const settingsLayer = Layer.effect(
    ServerSettingsModule.ServerSettingsService,
    Effect.gen(function* () {
      const ref = yield* Ref.make(settingsValue);
      return {
        getSettings: Ref.get(ref),
        subscribeChanges: Effect.succeed(Stream.empty),
      } as unknown as ServerSettingsModule.ServerSettingsService["Service"];
    }),
  );

  const serverEnvironmentLayer = Layer.succeed(
    ServerEnvironment.ServerEnvironment,
    ServerEnvironment.ServerEnvironment.of({
      getEnvironmentId: Effect.succeed(LOCAL_ENV_ID),
      getDescriptor: Effect.succeed(TEST_DESCRIPTOR),
    }),
  );

  const launchedThreads: Array<{ readonly threadId: ThreadId; readonly title: string }> = [];
  const threadLaunchLayer = Layer.succeed(ThreadLaunchService.ThreadLaunchService, {
    launch: (input: { readonly threadId: ThreadId; readonly title: string }) => {
      launchedThreads.push({ threadId: input.threadId, title: input.title });
      return Effect.succeed({ threadId: input.threadId });
    },
  } as unknown as ThreadLaunchService.ThreadLaunchService["Service"]);

  const threadManagementLayer = Layer.succeed(ThreadManagementService.ThreadManagementService, {
    sendToThread: () => Effect.void,
    waitForThread: () => Effect.succeed({ run: { status: "completed" } }),
  } as unknown as ThreadManagementService.ThreadManagementService["Service"]);

  const managedProjectsLayer = Layer.succeed(ManagedProjectFolders.ManagedProjectFolders, {
    ensureScratchProject: Effect.succeed({ projectId: LOCAL_PROJECT_ID }),
  } as unknown as ManagedProjectFolders.ManagedProjectFolders["Service"]);

  const schedulerLayer = Layer.succeed(
    Scheduler.Scheduler,
    Scheduler.Scheduler.of({
      register: () => Effect.void,
    }),
  );

  const storesLayer = Layer.mergeAll(
    CommandStore.layer,
    ProjectStoreV2.layer,
    ProjectionStoreV2.layer.pipe(Layer.provide(NodeCrypto.layerDigest)),
  ).pipe(Layer.provideMerge(sqliteLayer));

  const commandLayer = CommandService.layer.pipe(
    Layer.provideMerge(storesLayer),
    Layer.provideMerge(htmlRenderLayer),
    Layer.provideMerge(settingsLayer),
    Layer.provideMerge(serverEnvironmentLayer),
    Layer.provideMerge(threadLaunchLayer),
    Layer.provideMerge(threadManagementLayer),
    Layer.provideMerge(managedProjectsLayer),
    Layer.provideMerge(schedulerLayer),
  );

  return { layer: commandLayer, launchedThreads };
}

describe("CommandStore", () => {
  it.layer(CommandStore.layer.pipe(Layer.provideMerge(SqlitePersistence.layerMemory)))(
    "persists state and project views in SQLite",
    (it) => {
      it.effect("round-trips state and ordered project views", () =>
        Effect.gen(function* () {
          const store = yield* CommandStore.CommandStore;
          const initial = yield* store.getState;
          assert.strictEqual(initial.threadId, null);
          assert.strictEqual(initial.lastRefreshedAt, null);

          const now = IsoDateTime.make("2026-12-12T04:00:00.000Z");
          const threadId = ThreadId.make("command-thread-1");
          yield* store.saveState({
            threadId,
            projectId: LOCAL_PROJECT_ID,
            lastCheckedAt: now,
            lastRefreshedAt: now,
            lastFingerprint: "abc123",
            lastError: null,
          });
          const saved = yield* store.getState;
          assert.strictEqual(saved.threadId, threadId);
          assert.strictEqual(saved.projectId, LOCAL_PROJECT_ID);
          assert.strictEqual(saved.lastFingerprint, "abc123");

          yield* store.upsertProject({
            id: "sync-engine",
            title: "Sync Engine v3",
            tagline: "Lowering P99 WebSocket fan-out latency",
            health: "needs_attention",
            statusLabel: "Investigating spike",
            summary: "Two threads optimizing relay fan-out across local and GPU host.",
            metrics: [{ label: "P99", value: "42ms", delta: "-18%", tone: "positive" }],
            threads: [
              {
                environmentId: LOCAL_ENV_ID,
                environmentLabel: "Mac Studio",
                threadId: "t-1",
                threadTitle: "Profile WS frame batching",
                phase: "running",
              },
            ],
            machineLabels: ["Mac Studio"],
            htmlAttachmentId: "att-1",
            htmlHeight: 640,
            htmlHeights: [[800, 640]],
            artifactCount: 2,
            sortOrder: 1,
            createdAt: now,
            updatedAt: now,
          });

          yield* store.upsertProject({
            id: "wade-rebrand",
            title: "Wade Rebrand",
            tagline: "App icon and Command tab launch",
            health: "on_track",
            statusLabel: "Ready to ship",
            summary: "All icon exports and i18n catalogs verified.",
            metrics: [{ label: "Icons", value: "33/33", tone: "positive" }],
            threads: [],
            machineLabels: ["Mac Studio"],
            htmlAttachmentId: null,
            artifactCount: 1,
            sortOrder: 0,
            createdAt: now,
            updatedAt: now,
          });

          const list = yield* store.listProjects;
          expect(list.map((p) => p.id)).toEqual(["wade-rebrand", "sync-engine"]);
          expect(list[1]?.metrics[0]?.delta).toBe("-18%");
          expect(list[1]?.htmlHeights).toEqual([[800, 640]]);

          const removed = yield* store.deleteProject("sync-engine");
          assert.strictEqual(removed, true);
          const removedAgain = yield* store.deleteProject("sync-engine");
          assert.strictEqual(removedAgain, false);

          const remaining = yield* store.listProjects;
          expect(remaining.map((p) => p.id)).toEqual(["wade-rebrand"]);
        }),
      );
    },
  );
});

describe("CommandService", () => {
  it.effect("publishes visual HTML project views, updates them, and deletes settled ones", () => {
    const { layer } = makeCommandTestLayer();
    return Effect.gen(function* () {
      const command = yield* CommandService.CommandService;
      const serverConfig = yield* ServerConfig.ServerConfig;
      const fs = yield* FileSystem.FileSystem;

      const created = yield* command.upsertProject({
        id: "Wade Launch!",
        title: "Wade Launch",
        tagline: "Rebrand + Command mission control",
        health: "on_track",
        statusLabel: "On track",
        summary: "All surfaces building green with updated app icons.",
        metrics: [
          {
            label: "Surfaces",
            value: "4/4",
            delta: "Web, Desktop, Mobile, Server",
            tone: "positive",
          },
        ],
        threads: [
          {
            environmentId: LOCAL_ENV_ID,
            environmentLabel: "Mac Studio",
            threadId: "thread-wade-1",
            threadTitle: "Replace PR tab with Command",
            phase: "running",
          },
        ],
        html: "<!doctype html><html><body><main><h1>Wade Launch</h1><svg viewBox='0 0 100 40'><rect width='80' height='20'/></svg></main></body></html>",
        height: 680,
        artifactCount: 3,
      });

      expect(created.id).toBe("wade-launch");
      expect(created.machineLabels).toEqual(["Mac Studio"]);
      expect(created.htmlAttachmentId).not.toBeNull();
      expect(created.htmlHeight).toBe(680);

      const attachmentPath = resolveAttachmentPathById({
        attachmentsDir: serverConfig.attachmentsDir,
        attachmentId: created.htmlAttachmentId!,
      });
      assert.isNotNull(attachmentPath);
      const htmlOnDisk = yield* fs.readFileString(attachmentPath!);
      expect(htmlOnDisk).toContain("Wade Launch");

      const stateAfterCreate = yield* command.getState;
      expect(stateAfterCreate.projects).toHaveLength(1);
      expect(stateAfterCreate.projects[0]?.id).toBe("wade-launch");

      const updated = yield* command.upsertProject({
        id: "wade-launch",
        title: "Wade Launch",
        tagline: "Final verification pass",
        health: "wrapping_up",
        statusLabel: "Wrapping up",
        summary: "Final screenshots captured.",
        metrics: [{ label: "Checks", value: "100%", tone: "positive" }],
        threads: created.threads,
      });
      expect(updated.createdAt).toBe(created.createdAt);
      expect(updated.htmlAttachmentId).toBe(created.htmlAttachmentId);
      expect(updated.health).toBe("wrapping_up");

      const afterDelete = yield* command.deleteProject("wade-launch");
      expect(afterDelete.projects).toHaveLength(0);
    }).pipe(Effect.provide(layer));
  });

  it.effect("aggregates local and client-observed cross-machine threads without duplicates", () => {
    const { layer } = makeCommandTestLayer();
    return Effect.gen(function* () {
      const command = yield* CommandService.CommandService;
      const projectStore = yield* ProjectStoreV2.ProjectStoreV2;
      const projectionStore = yield* ProjectionStoreV2.ProjectionStoreV2;

      const at = "2026-12-12T04:05:00.000Z";
      yield* projectStore.apply({
        sequence: 1,
        eventId: EventId.make("evt-proj-1"),
        aggregateKind: "project",
        aggregateId: LOCAL_PROJECT_ID,
        occurredAt: at,
        commandId: null,
        causationEventId: null,
        correlationId: null,
        metadata: {},
        type: "project.created",
        payload: {
          projectId: LOCAL_PROJECT_ID,
          title: "Wade Core",
          workspaceRoot: "/tmp/wade-core",
          defaultModelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
          scripts: [],
          createdAt: at,
          updatedAt: at,
        },
      });

      const localThreadId = ThreadId.make("local-thread-1");
      const atUtc = DateTime.makeUnsafe(at);
      yield* projectionStore.apply({
        id: EventId.make("evt-thread-1"),
        type: "thread.created",
        threadId: localThreadId,
        occurredAt: atUtc,
        payload: {
          createdBy: "user",
          creationSource: "web",
          id: localThreadId,
          projectId: LOCAL_PROJECT_ID,
          title: "Build Command tab",
          providerInstanceId: ProviderInstanceId.make("codex"),
          modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
          runtimeMode: "full-access",
          interactionMode: "default",
          branch: "t3/command",
          worktreePath: null,
          activeProviderThreadId: null,
          lineage: {
            parentThreadId: null,
            relationshipToParent: null,
            rootThreadId: localThreadId,
          },
          forkedFrom: null,
          createdAt: atUtc,
          updatedAt: atUtc,
          archivedAt: null,
          settledOverride: null,
          settledAt: null,
          lastVisitedAt: null,
          deletedAt: null,
        },
      });

      const observed: ReadonlyArray<CommandObservedThread> = [
        // Duplicate of local env should be ignored in favor of authoritative local snapshot.
        {
          environmentId: LOCAL_ENV_ID,
          environmentLabel: "Mac Studio",
          threadId: localThreadId,
          threadTitle: "Stale client duplicate",
          phase: "idle",
          updatedAt: IsoDateTime.make("2026-12-12T03:00:00.000Z"),
        },
        // Remote GPU box thread should be included.
        {
          environmentId: "env-gpu-box",
          environmentLabel: "linux-gpu-01",
          threadId: "remote-thread-9",
          threadTitle: "Benchmark sync throughput",
          projectTitle: "Sync Engine",
          branch: "perf/ws-batch",
          phase: "running",
          modelTitle: "claude-opus-4-6",
          updatedAt: IsoDateTime.make("2026-12-12T04:06:00.000Z"),
        },
      ];

      yield* command.syncObservedThreads(observed);
      const snapshot = yield* command.collectActivitySnapshot;

      expect(snapshot.machines).toHaveLength(2);
      expect(snapshot.activeThreads).toHaveLength(2);
      expect(snapshot.activeThreads[0]?.environmentLabel).toBe("linux-gpu-01");
      expect(snapshot.activeThreads[0]?.threadId).toBe("remote-thread-9");
      expect(snapshot.activeThreads[1]?.source).toBe("local");
      expect(snapshot.activeThreads[1]?.threadTitle).toBe("Build Command tab");

      const state = yield* command.getState;
      expect(state.connectedMachineCount).toBe(2);
      expect(state.activeThreadCount).toBe(2);
    }).pipe(Effect.provide(layer));
  });

  it.effect("requires configured model on manual refresh and resets thread cleanly", () => {
    const unconfigured = makeCommandTestLayer({ commandModelSelection: null });
    const configured = makeCommandTestLayer({
      commandModelSelection: {
        instanceId: ProviderInstanceId.make("codex"),
        model: "gpt-5.4",
        options: [{ id: "reasoningEffort", value: "high" }],
      },
    });

    return Effect.gen(function* () {
      const failExit = yield* Effect.exit(
        Effect.flatMap(CommandService.CommandService, (svc) =>
          svc.refreshNow({ force: true }),
        ).pipe(Effect.provide(unconfigured.layer)),
      );
      expect(Exit.isFailure(failExit)).toBe(true);

      yield* Effect.gen(function* () {
        const svc = yield* CommandService.CommandService;
        const ensured = yield* svc.ensureThread;
        expect(configured.launchedThreads).toHaveLength(1);
        expect(configured.launchedThreads[0]?.title).toBe("Command");

        const stateBeforeReset = yield* svc.getState;
        expect(stateBeforeReset.threadId).toBe(ensured.threadId);

        const stateAfterReset = yield* svc.resetThread;
        expect(stateAfterReset.threadId).toBeNull();
        expect(stateAfterReset.lastError).toBeNull();
      }).pipe(Effect.provide(configured.layer));
    });
  });
});
