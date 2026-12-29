import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  AuthAccessWriteScope,
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  type AuthEnvironmentScope,
} from "@t3tools/contracts/auth";
import {
  AuthSessionId,
  EnvironmentId,
  ProjectId,
  RunId,
  RuntimeRequestId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import type { ExecutionEnvironmentDescriptor } from "@t3tools/contracts/environment";
import {
  CoordinatorInviteMemberResponse,
  CoordinatorStateResponse,
  CoordinatorWidgetSnapshot,
  EnvironmentAuthenticatedAuth,
  EnvironmentAuthenticatedPrincipal,
  EnvironmentHttpApi,
} from "@t3tools/contracts/environmentHttp";
import type { OrchestrationProjectShell } from "@t3tools/contracts/orchestrationProject";
import type {
  OrchestrationV2DomainEvent,
  OrchestrationV2ThreadShell,
} from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { UsageLimitSourceSnapshot } from "@t3tools/contracts/providerUsageLimits";
import type { RelayAgentActivityState } from "@t3tools/contracts/relay";
import type { ServerProvider } from "@t3tools/contracts/server";
import { UsageLimitSourceId } from "@t3tools/contracts/usageLimitSourceId";
import { DEFAULT_SIGNAL_EXPORT } from "@t3tools/shared/observability";
import * as OtelEnvironment from "@t3tools/shared/otelEnvironment";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as Etag from "effect/http/Etag";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientError from "effect/http/HttpClientError";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as HttpPlatform from "effect/http/HttpPlatform";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import type { AgentAwarenessThread } from "../orchestration-v2/ProjectionStore.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as UsageLimitSources from "../usage/UsageLimitSources.ts";
import * as CoordinatorApnsClient from "./CoordinatorApnsClient.ts";
import * as CoordinatorService from "./CoordinatorService.ts";
import * as CoordinatorStore from "./CoordinatorStore.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import * as SpaceSummaries from "./SpaceSummaries.ts";
import * as CoordinatorHttp from "./http.ts";

class CoordinatorTestApi extends HttpApi.make("environment").add(
  EnvironmentHttpApi.groups.coordinator,
) {}

const decodeStateResponse = Schema.decodeUnknownSync(Schema.toCodecJson(CoordinatorStateResponse));
const decodeInviteResponse = Schema.decodeUnknownSync(
  Schema.toCodecJson(CoordinatorInviteMemberResponse),
);
const decodeWidgetSnapshot = Schema.decodeUnknownSync(
  Schema.toCodecJson(CoordinatorWidgetSnapshot),
);

const localEnvId = EnvironmentId.make("env-mac-mini");
const memberEnvId = EnvironmentId.make("env-macbook-pro");
const projectId = ProjectId.make("proj-wade");

function makeServerConfigLayer(baseDir: string) {
  return Layer.effect(
    ServerConfig.ServerConfig,
    Effect.gen(function* () {
      const derived = yield* ServerConfig.deriveServerPaths(baseDir, undefined);
      return {
        ...derived,
        baseDir,
        logLevel: "Error" as const,
        traceMinLevel: "Info" as const,
        traceTimingEnabled: false,
        traceBatchWindowMs: 200,
        traceMaxBytes: 1024,
        traceMaxFiles: 1,
        otlpTracesUrl: undefined,
        otlpMetricsUrl: undefined,
        otlpLogsUrl: undefined,
        otlpTracesExport: DEFAULT_SIGNAL_EXPORT,
        otlpMetricsExport: DEFAULT_SIGNAL_EXPORT,
        otlpLogsExport: DEFAULT_SIGNAL_EXPORT,
        otelEnvironment: OtelEnvironment.none,
        staticDir: undefined,
        devAllowedOrigins: [],
        desktopBootstrapToken: undefined,
        logWebSocketEvents: false,
        tailscaleServeEnabled: false,
        tailscaleServePort: 443,
        mode: "web" as const,
        cwd: baseDir,
        host: "localhost",
        port: 3773,
        devUrl: undefined,
        noBrowser: true,
        startupPresentation: "browser" as const,
        autoBootstrapProjectFromCwd: false,
      };
    }),
  );
}

function makeThreadShell(
  overrides: Partial<OrchestrationV2ThreadShell> & {
    readonly id: ThreadId;
    readonly title: string;
    readonly status: OrchestrationV2ThreadShell["status"];
    readonly updatedAt: DateTime.Utc;
  },
): OrchestrationV2ThreadShell {
  return {
    projectId,
    providerInstanceId: ProviderInstanceId.make("codex"),
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    activeProviderThreadId: null,
    lineage: { rootThreadId: overrides.id, parentThreadId: null, relationshipToParent: null },
    forkedFrom: null,
    createdBy: "user",
    creationSource: "mobile",
    latestRunId: null,
    activeRunId: null,
    pendingRuntimeRequest: null,
    latestVisibleMessage: null,
    latestUserMessageAt: null,
    hasActionableProposedPlan: false,
    itemCount: 0,
    visibleItemCount: 0,
    createdAt: overrides.updatedAt,
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    lastVisitedAt: null,
    deletedAt: null,
    ...overrides,
  };
}

function makeProvider(instanceId: string, checkedAt: string, usedPercent?: number): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(instanceId),
    driver: ProviderDriverKind.make("codex"),
    enabled: true,
    installed: true,
    version: "1.0.0",
    status: "ready",
    auth: { status: "authenticated", email: "user@example.com" },
    checkedAt,
    models: [{ slug: "gpt-5.4", name: "GPT-5.4", isCustom: false, capabilities: null }],
    slashCommands: [{ name: "help", description: "Help" }],
    skills: [],
    ...(usedPercent === undefined
      ? {}
      : {
          usageLimits: {
            checkedAt,
            windows: [
              {
                id: "session",
                kind: "session" as const,
                label: "5 hours",
                usedPercent,
                resetsAt: "2099-01-01T00:00:00.000Z",
              },
            ],
          },
        }),
  };
}

function makeMemberActivity(
  overrides: Partial<RelayAgentActivityState> & {
    readonly environmentId: EnvironmentId;
    readonly threadId: ThreadId;
    readonly phase: RelayAgentActivityState["phase"];
    readonly updatedAt: string;
  },
): RelayAgentActivityState {
  return {
    projectTitle: "wade",
    threadTitle: "Implement coordinator",
    headline: "Agent is working",
    modelTitle: "gpt-5.4",
    deepLink: `/threads/${overrides.environmentId}/${overrides.threadId}`,
    ...overrides,
  };
}

const DEFAULT_PREFS = {
  notificationsEnabled: true,
  liveActivitiesEnabled: true,
  notifyOnApproval: true,
  notifyOnInput: true,
  notifyOnCompletion: true,
  notifyOnFailure: true,
} as const;

const makeTestHarness = (options?: {
  readonly apnsConfigured?: boolean;
  readonly serviceOptions?: CoordinatorService.CoordinatorServiceOptions;
}) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-coordinator-test-" });
    const threads = new Map<ThreadId, OrchestrationV2ThreadShell>();
    const providersRef: { current: ReadonlyArray<ServerProvider> } = {
      current: [makeProvider("codex", "2026-10-18T10:00:00.000Z", 20)],
    };
    const sourcesRef: { current: ReadonlyArray<UsageLimitSourceSnapshot> } = {
      current: [
        {
          id: UsageLimitSourceId.make("cliproxy-hub"),
          kind: "cliproxy",
          label: "Local Hub",
          checkedAt: "2026-10-18T10:00:00.000Z",
          accounts: [],
        },
      ],
    };
    const domainEvents = yield* PubSub.unbounded<OrchestrationV2DomainEvent>();
    const sentNotifications: Array<CoordinatorApnsClient.CoordinatorApnsNotificationInput> = [];
    const sentLiveActivities: Array<CoordinatorApnsClient.CoordinatorApnsLiveActivityInput> = [];
    const outboundRequests: Array<{
      readonly method: string;
      readonly url: string;
      readonly authorization: string | undefined;
      readonly body: unknown;
    }> = [];

    let notificationHandler: (
      input: CoordinatorApnsClient.CoordinatorApnsNotificationInput,
    ) => CoordinatorApnsClient.CoordinatorApnsDeliveryResult = () => ({
      ok: true,
      status: 200,
      apnsId: "apns-notif-1",
    });
    let liveActivityHandler: (
      input: CoordinatorApnsClient.CoordinatorApnsLiveActivityInput,
    ) => CoordinatorApnsClient.CoordinatorApnsDeliveryResult = () => ({
      ok: true,
      status: 200,
      apnsId: "apns-la-1",
    });
    let nextOutboundStatus: number | "network-error" = 200;

    const descriptor: ExecutionEnvironmentDescriptor = {
      environmentId: localEnvId,
      label: "Mac Mini",
      platform: { os: "darwin", arch: "arm64" },
      serverVersion: "1.0.0",
      capabilities: { repositoryIdentity: true },
    };
    const project: OrchestrationProjectShell = {
      id: projectId,
      title: "wade",
      workspaceRoot: "/Users/carlos/wade",
      defaultModelSelection: null,
      scripts: [],
      createdAt: "2026-10-01T00:00:00.000Z",
      updatedAt: "2026-10-01T00:00:00.000Z",
    };

    const mockHttpClient = HttpClient.make((request) =>
      Effect.gen(function* () {
        const bodyText =
          request.body._tag === "Uint8Array" ? new TextDecoder().decode(request.body.body) : "";
        outboundRequests.push({
          method: request.method,
          url: request.url,
          authorization: request.headers.authorization,
          body: bodyText.length > 0 ? JSON.parse(bodyText) : null,
        });
        if (nextOutboundStatus === "network-error") {
          return yield* new HttpClientError.HttpClientError({
            reason: new HttpClientError.TransportError({
              request,
              cause: new Error("simulated network error"),
            }),
          });
        }
        return HttpClientResponse.fromWeb(
          request,
          new Response(JSON.stringify({ ok: nextOutboundStatus === 200 }), {
            status: nextOutboundStatus,
            headers: { "content-type": "application/json" },
          }),
        );
      }),
    );

    const apnsConfigured = options?.apnsConfigured ?? true;
    const apnsLayer = Layer.succeed(
      CoordinatorApnsClient.CoordinatorApnsClient,
      CoordinatorApnsClient.CoordinatorApnsClient.of({
        isConfigured: apnsConfigured,
        hasLocalCredentials: apnsConfigured,
        envRelayUrl: null,
        defaultBundleId: "xyz.carlosdp.wade",
        sendNotification: (input) =>
          Effect.sync(() => {
            sentNotifications.push(input);
            return notificationHandler(input);
          }),
        sendLiveActivity: (input) =>
          Effect.sync(() => {
            sentLiveActivities.push(input);
            return liveActivityHandler(input);
          }),
      }),
    );

    const configLayer = makeServerConfigLayer(baseDir).pipe(Layer.provide(NodeServices.layer));
    const secretStoreLayer = ServerSecretStore.layer.pipe(
      Layer.provide(configLayer),
      Layer.provide(NodeCrypto.layer),
      Layer.provide(NodeServices.layer),
    );
    const storeLayer = CoordinatorStore.layer.pipe(
      Layer.provide(configLayer),
      Layer.provide(secretStoreLayer),
      Layer.provide(NodeServices.layer),
    );

    const envLayer = Layer.succeed(
      ServerEnvironment.ServerEnvironment,
      ServerEnvironment.ServerEnvironment.of({
        getEnvironmentId: Effect.succeed(localEnvId),
        getDescriptor: Effect.succeed(descriptor),
      }),
    );

    const threadLayer = Layer.succeed(ThreadManagementService.ThreadManagementService, {
      getThreadRecords: (threadId: ThreadId) =>
        Effect.succeed({
          thread: { id: threadId },
          messages: [{ text: "Reviewing " + threadId }],
          runs: [{ id: "run-1" }],
          runtimeRequests: threadId === "request" ? [{ id: "q" }] : [],
          turnItems: [{ type: "user_input_request", questions: [{ question: "Which branch?" }] }],
        }),
      streamDomainEvents: Stream.fromPubSub(domainEvents),
      streamReactorEvents: () => Stream.fromPubSub(domainEvents),
      getShellSnapshot: () =>
        Effect.sync(() => ({
          schemaVersion: 2 as const,
          snapshotSequence: 1,
          threads: [...threads.values()],
          archivedThreads: [],
        })),
      getAgentAwarenessSnapshot: (targetThreadId?: ThreadId) =>
        Effect.sync(() => ({
          threads:
            targetThreadId !== undefined
              ? (() => {
                  const found = threads.get(targetThreadId);
                  return found ? [found as unknown as AgentAwarenessThread] : [];
                })()
              : ([...threads.values()] as unknown as Array<AgentAwarenessThread>),
        })),
      listActiveShellIndex: () =>
        Effect.sync(() =>
          [...threads.values()].map((t) => ({
            id: t.id,
            projectId: t.projectId,
            lineage: t.lineage,
            mayBeLive: t.status === "running" || t.pendingRuntimeRequest !== null,
          })),
        ),
    } as unknown as ThreadManagementService.ThreadManagementService["Service"]);

    const projectLayer = Layer.succeed(ProjectStore.ProjectStoreV2, {
      listShells: () => Effect.succeed([project]),
    } as unknown as ProjectStore.ProjectStoreV2["Service"]);

    const providerLayer = Layer.succeed(ProviderRegistry.ProviderRegistry, {
      getProviders: Effect.sync(() => providersRef.current),
      refreshUsageLimits: () => Effect.void,
    } as unknown as ProviderRegistry.ProviderRegistry["Service"]);

    const usageLayer = Layer.succeed(UsageLimitSources.UsageLimitSources, {
      current: Effect.sync(() => sourcesRef.current),
      refresh: Effect.void,
    } as unknown as UsageLimitSources.UsageLimitSources["Service"]);

    const httpClientLayer = Layer.succeed(HttpClient.HttpClient, mockHttpClient);

    const serviceLayer = Layer.effect(
      CoordinatorService.CoordinatorService,
      CoordinatorService.makeWithOptions({
        completionConfirmDelayMs: 3_000,
        sweepIntervalMs: 60_000,
        memberSyncIntervalMs: 10 * 60_000,
        ...options?.serviceOptions,
      }),
    ).pipe(
      Layer.provideMerge(storeLayer),
      Layer.provideMerge(configLayer),
      Layer.provideMerge(secretStoreLayer),
      Layer.provide(apnsLayer),
      Layer.provide(envLayer),
      Layer.provide(threadLayer),
      Layer.provide(projectLayer),
      Layer.provide(providerLayer),
      Layer.provide(usageLayer),
      Layer.provide(httpClientLayer),
      Layer.provideMerge(NodeServices.layer),
    );

    const prompts: string[] = [];
    const summariesLayer = SpaceSummaries.layer.pipe(
      Layer.provide(serviceLayer),
      Layer.provide(threadLayer),
      Layer.provide(envLayer),
      Layer.provide(providerLayer),
      Layer.provide(ServerSettings.layerTest()),
      Layer.provide(
        Layer.succeed(TextGeneration.TextGeneration, {
          generateSpaceSummary: ({ prompt }: { prompt: string }) =>
            Effect.sync(() => {
              prompts.push(prompt);
              if (prompt.includes("Reviewing narrator"))
                return { summary: "I’m preparing a concise speech bubble." };
              if (prompt.includes("Reviewing bubble"))
                return { summary: "I’m reviewing the bubble." };
              if (prompt.includes("Reviewing controller"))
                return { summary: "J’ai déployé le contrôleur." };
              return { summary: "Step " + prompts.length };
            }),
        } as unknown as TextGeneration.TextGeneration["Service"]),
      ),
      Layer.provide(NodeServices.layer),
      Layer.orDie,
    );

    return {
      prompts,
      summariesLayer,
      baseDir,
      threads,
      providersRef,
      sourcesRef,
      domainEvents,
      sentNotifications,
      sentLiveActivities,
      outboundRequests,
      setNextNotificationResult: (
        fn: (
          input: CoordinatorApnsClient.CoordinatorApnsNotificationInput,
        ) => CoordinatorApnsClient.CoordinatorApnsDeliveryResult,
      ) => {
        notificationHandler = fn;
      },
      setNextLiveActivityResult: (
        fn: (
          input: CoordinatorApnsClient.CoordinatorApnsLiveActivityInput,
        ) => CoordinatorApnsClient.CoordinatorApnsDeliveryResult,
      ) => {
        liveActivityHandler = fn;
      },
      setNextOutboundStatus: (status: number | "network-error") => {
        nextOutboundStatus = status;
      },
      serviceLayer: serviceLayer.pipe(Layer.orDie),
    };
  });

it.effect("persists hub config, hashed member tokens, devices, and upstream secret cleanly", () =>
  Effect.gen(function* () {
    const harness = yield* makeTestHarness();

    yield* Effect.gen(function* () {
      const store = yield* CoordinatorStore.CoordinatorStore;
      const serverConfig = yield* ServerConfig.ServerConfig;
      const secrets = yield* ServerSecretStore.ServerSecretStore;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;

      const initialHub = yield* store.getHubConfig;
      expect(initialHub).toEqual({ enabled: false, members: [], devices: [] });

      yield* store.setHubEnabled(true);
      const token = "super-secret-member-token-123";
      const tokenHash = CoordinatorStore.hashCoordinatorMemberToken(token);
      yield* store.upsertMember({
        environmentId: memberEnvId,
        label: "MacBook Pro",
        tokenHash,
        addedAt: "2026-10-18T10:00:00.000Z",
      });

      // Raw token must never appear in persisted JSON.
      const hubFilePath = path.join(serverConfig.stateDir, "coordinator-hub.json");
      const rawHubJson = yield* fs.readFileString(hubFilePath);
      expect(rawHubJson).not.toContain(token);
      expect(rawHubJson).toContain(tokenHash);

      const verified = yield* store.findMemberByToken(token);
      expect(verified.hubEnabled).toBe(true);
      expect(verified.member?.environmentId).toBe(memberEnvId);

      const wrongToken = yield* store.findMemberByToken("wrong-token");
      expect(wrongToken.member).toBeNull();

      // Device + Live Activity registration preserves activity token across device updates.
      yield* store.upsertDevice({
        deviceId: "ios-1",
        label: "Carlos iPhone",
        platform: "ios",
        bundleId: "xyz.carlosdp.wade",
        apsEnvironment: "production",
        pushToken: "push-tok-1",
        preferences: DEFAULT_PREFS,
        updatedAt: "2026-10-18T10:01:00.000Z",
      });
      yield* store.registerLiveActivity({
        deviceId: "ios-1",
        activityPushToken: "la-tok-1",
        defaultBundleId: "xyz.carlosdp.wade",
        updatedAt: "2026-10-18T10:02:00.000Z",
      });
      const updatedDevice = yield* store.upsertDevice({
        deviceId: "ios-1",
        label: "Carlos iPhone 16",
        platform: "ios",
        bundleId: "xyz.carlosdp.wade",
        apsEnvironment: "production",
        pushToken: "push-tok-2",
        preferences: DEFAULT_PREFS,
        updatedAt: "2026-10-18T10:03:00.000Z",
      });
      expect(updatedDevice.activityPushToken).toBe("la-tok-1");
      expect(updatedDevice.pushToken).toBe("push-tok-2");

      // Upstream config stores token in ServerSecretStore and removes it on clear.
      yield* store.saveUpstream({
        coordinatorEnvironmentId: memberEnvId,
        coordinatorLabel: "MacBook Pro",
        coordinatorUrl: "https://macbook.tailnet.ts.net",
        memberToken: "upstream-bearer-secret",
        status: "connected",
        lastSyncedAt: "2026-10-18T10:04:00.000Z",
        lastError: null,
      });
      const secretBeforeClear = yield* secrets.get("coordinator-member-token");
      expect(Option.isSome(secretBeforeClear)).toBe(true);
      const upstream = yield* store.getUpstream;
      expect(upstream?.memberToken).toBe("upstream-bearer-secret");

      yield* store.clearUpstream;
      expect(yield* store.getUpstream).toBeNull();
      expect(Option.isNone(yield* secrets.get("coordinator-member-token"))).toBe(true);
    }).pipe(Effect.provide(harness.serviceLayer));
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "promotes to coordinator, invites members, prevents spoofing, and delivers Live Activities & fallback alerts",
  () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(
        DateTime.toEpochMillis(DateTime.makeUnsafe("2026-10-18T10:00:00.000Z")),
      );
      const harness = yield* makeTestHarness();

      yield* Effect.gen(function* () {
        const coordinator = yield* CoordinatorService.CoordinatorService;

        // Inviting while standalone fails.
        const inviteBeforeEnable = yield* Effect.exit(
          coordinator.inviteMember({
            memberEnvironmentId: memberEnvId,
            memberLabel: "MacBook Pro",
          }),
        );
        expect(Exit.isFailure(inviteBeforeEnable)).toBe(true);

        // Promote to coordinator.
        const promoted = yield* coordinator.setRole({ enabled: true });
        expect(promoted.role).toBe("coordinator");
        expect(promoted.apnsConfigured).toBe(true);

        // Self-invite is refused.
        const selfInvite = yield* Effect.exit(
          coordinator.inviteMember({
            memberEnvironmentId: localEnvId,
            memberLabel: "Self",
          }),
        );
        expect(Exit.isFailure(selfInvite)).toBe(true);

        // Invite remote member.
        const { memberToken } = yield* coordinator.inviteMember({
          memberEnvironmentId: memberEnvId,
          memberLabel: "MacBook Pro",
        });
        expect(memberToken.length).toBeGreaterThan(20);
        const authedEnvId = yield* coordinator.authenticateMemberBearer(`Bearer ${memberToken}`);
        expect(authedEnvId).toBe(memberEnvId);

        // Register two devices: one with Live Activity, one alert-push-only.
        yield* coordinator.registerDevice({
          deviceId: "iphone-la",
          label: "iPhone LA",
          platform: "ios",
          bundleId: "xyz.carlosdp.wade",
          apsEnvironment: "production",
          pushToken: "push-la",
          preferences: DEFAULT_PREFS,
        });
        yield* coordinator.registerLiveActivity({
          deviceId: "iphone-la",
          activityPushToken: "la-token-1",
        });
        yield* coordinator.registerDevice({
          deviceId: "iphone-alert-only",
          label: "iPhone Alert",
          platform: "ios",
          bundleId: "xyz.carlosdp.wade",
          apsEnvironment: "production",
          pushToken: "push-alert-only",
          preferences: {
            ...DEFAULT_PREFS,
            liveActivitiesEnabled: false,
          },
        });

        // Member sends running activity with SPOOFED environmentId — coordinator enforces bound memberEnvId!
        const threadA = ThreadId.make("thread-a");
        yield* coordinator.ingestMemberActivity(memberEnvId, {
          threadId: threadA,
          state: makeMemberActivity({
            environmentId: EnvironmentId.make("spoofed-env"),
            threadId: threadA,
            phase: "running",
            updatedAt: "2026-10-18T10:00:00.000Z",
          }),
        });

        // Live Activity updated silently (no alert); alert-only phone did NOT buzz on "running".
        expect(harness.sentLiveActivities).toHaveLength(1);
        expect(harness.sentLiveActivities[0]?.event).toBe("update");
        expect(harness.sentLiveActivities[0]?.alert).toBeNull();
        expect(harness.sentLiveActivities[0]?.state?.activities[0]?.environmentId).toBe(
          memberEnvId,
        );
        expect(harness.sentNotifications).toHaveLength(0);

        // Transition to waiting_for_approval -> both devices alert!
        yield* coordinator.ingestMemberActivity(memberEnvId, {
          threadId: threadA,
          requestKey: "req-approve-1",
          state: makeMemberActivity({
            environmentId: memberEnvId,
            threadId: threadA,
            phase: "waiting_for_approval",
            headline: "Approval needed",
            updatedAt: "2026-10-18T10:00:10.000Z",
          }),
        });
        expect(harness.sentLiveActivities).toHaveLength(2);
        expect(harness.sentLiveActivities[1]?.alert).toEqual({
          title: "Implement coordinator",
          body: "Approval: wade",
        });
        expect(harness.sentNotifications).toHaveLength(1);
        expect(harness.sentNotifications[0]?.token).toBe("push-alert-only");
        expect(harness.sentNotifications[0]?.environmentId).toBe(memberEnvId);

        // Renaming the waiting thread with same requestKey must NOT re-buzz!
        yield* coordinator.ingestMemberActivity(memberEnvId, {
          threadId: threadA,
          requestKey: "req-approve-1",
          state: makeMemberActivity({
            environmentId: memberEnvId,
            threadId: threadA,
            threadTitle: "Renamed thread",
            phase: "waiting_for_approval",
            headline: "Approval needed",
            updatedAt: "2026-10-18T10:00:20.000Z",
          }),
        });
        expect(harness.sentNotifications).toHaveLength(1);
        expect(harness.sentLiveActivities.at(-1)?.alert).toBeNull();

        // Periodic syncMemberState containing the same waiting thread + a spoofed row:
        // must NOT re-buzz and must drop the spoofed row.
        yield* coordinator.syncMemberState(memberEnvId, {
          activities: [
            makeMemberActivity({
              environmentId: memberEnvId,
              threadId: threadA,
              threadTitle: "Renamed thread",
              phase: "waiting_for_approval",
              headline: "Approval needed",
              updatedAt: "2026-10-18T10:00:20.000Z",
            }),
            makeMemberActivity({
              environmentId: EnvironmentId.make("spoofed-env"),
              threadId: ThreadId.make("spoofed-thread"),
              phase: "running",
              updatedAt: "2026-10-18T10:00:20.000Z",
            }),
          ],
          providers: [makeProvider("codex", "2026-10-18T10:05:00.000Z", 65)],
          usageLimitSources: [
            {
              id: UsageLimitSourceId.make("cliproxy-hub"),
              kind: "cliproxy",
              label: "Fresher Member Hub",
              checkedAt: "2026-10-18T10:05:00.000Z",
              accounts: [],
            },
          ],
        });
        expect(harness.sentNotifications).toHaveLength(1);

        // Merged widget snapshot contains member activity (without spoofed row) + freshest provider/usage.
        const widget = yield* coordinator.getWidgetSnapshot({ refreshLimits: false });
        expect(widget.activities.map((a) => `${a.environmentId}/${a.threadId}`)).toEqual([
          `${memberEnvId}/${threadA}`,
        ]);
        expect(widget.providers[0]?.models).toEqual([]);
        expect(widget.providers[0]?.usageLimits?.windows[0]?.usedPercent).toBe(65);
        expect(widget.usageLimitSources?.[0]?.label).toBe("Fresher Member Hub");
        expect(widget.members).toHaveLength(1);

        // Registering a new Live Activity replays current aggregate silently (no alert).
        yield* coordinator.registerLiveActivity({
          deviceId: "iphone-la-2",
          activityPushToken: "la-token-2",
        });
        const replayCall = harness.sentLiveActivities.at(-1);
        expect(replayCall?.token).toBe("la-token-2");
        expect(replayCall?.event).toBe("update");
        expect(replayCall?.alert).toBeNull();

        // Permanent APNs failure prunes dead push token.
        harness.setNextNotificationResult(() => ({
          ok: false,
          status: 410,
          reason: "Unregistered",
          apnsId: null,
        }));
        yield* coordinator.ingestMemberActivity(memberEnvId, {
          threadId: threadA,
          state: makeMemberActivity({
            environmentId: memberEnvId,
            threadId: threadA,
            phase: "failed",
            headline: "Agent failed",
            updatedAt: "2026-10-18T10:00:30.000Z",
          }),
        });
        expect(harness.sentNotifications).toHaveLength(2);
        const store = yield* CoordinatorStore.CoordinatorStore;
        const devicesAfterPrune = yield* store.listDevices;
        expect(
          devicesAfterPrune.find((d) => d.deviceId === "iphone-alert-only")?.pushToken,
        ).toBeNull();

        // Revoking member clears its activities & usage and ends Live Activities past grace window.
        yield* TestClock.adjust("3 minutes");
        yield* coordinator.revokeMember(memberEnvId);
        const widgetAfterRevoke = yield* coordinator.getWidgetSnapshot({ refreshLimits: false });
        expect(widgetAfterRevoke.activities).toHaveLength(0);
        expect(widgetAfterRevoke.members).toHaveLength(0);
        expect(harness.sentLiveActivities.some((call) => call.event === "end")).toBe(true);
      }).pipe(Effect.provide(harness.serviceLayer));
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "baselines local threads without buzzing, tracks subagent waits, confirms completions, and sweeps idle Live Activities",
  () =>
    Effect.gen(function* () {
      const startTime = DateTime.makeUnsafe("2026-10-18T10:00:00.000Z");
      yield* TestClock.setTime(DateTime.toEpochMillis(startTime));
      const harness = yield* makeTestHarness();

      const existingThreadId = ThreadId.make("thread-preexisting");
      const parentThreadId = ThreadId.make("thread-parent");
      const childThreadId = ThreadId.make("thread-subagent");

      // Existing waiting thread before start() should be baselined without buzzing.
      harness.threads.set(
        existingThreadId,
        makeThreadShell({
          id: existingThreadId,
          title: "Already waiting",
          status: "waiting",
          updatedAt: startTime,
          pendingRuntimeRequest: {
            id: RuntimeRequestId.make("req-old"),
            kind: "command",
            createdAt: startTime,
          },
        }),
      );

      yield* Effect.gen(function* () {
        const coordinator = yield* CoordinatorService.CoordinatorService;
        yield* coordinator.setRole({ enabled: true });
        yield* coordinator.registerDevice({
          deviceId: "iphone-1",
          label: "iPhone",
          platform: "ios",
          bundleId: "xyz.carlosdp.wade",
          apsEnvironment: "production",
          pushToken: "push-1",
          preferences: {
            ...DEFAULT_PREFS,
            liveActivitiesEnabled: false,
          },
        });
        yield* coordinator.registerDevice({
          deviceId: "iphone-la",
          label: "iPhone LA",
          platform: "ios",
          bundleId: "xyz.carlosdp.wade",
          apsEnvironment: "production",
          pushToken: null,
          preferences: DEFAULT_PREFS,
        });
        yield* coordinator.registerLiveActivity({
          deviceId: "iphone-la",
          activityPushToken: "la-sweep-tok",
        });

        yield* coordinator.start();
        yield* coordinator.drain;

        // Baseline must NOT trigger alert pushes.
        expect(harness.sentNotifications).toHaveLength(0);

        // Parent starts running, subagent requests approval -> parent alerts!
        const t1 = DateTime.makeUnsafe("2026-10-18T10:00:10.000Z");
        yield* TestClock.setTime(DateTime.toEpochMillis(t1));
        harness.threads.set(
          parentThreadId,
          makeThreadShell({
            id: parentThreadId,
            title: "Parent task",
            status: "running",
            activityRunStatus: "running",
            updatedAt: t1,
          }),
        );
        harness.threads.set(
          childThreadId,
          makeThreadShell({
            id: childThreadId,
            title: "Subagent",
            status: "waiting",
            activityRunStatus: "waiting",
            lineage: {
              rootThreadId: parentThreadId,
              parentThreadId,
              relationshipToParent: "subagent",
            },
            updatedAt: t1,
            pendingRuntimeRequest: {
              id: RuntimeRequestId.make("req-sub-1"),
              kind: "command",
              createdAt: t1,
            },
          }),
        );

        yield* PubSub.publish(harness.domainEvents, {
          type: "subagent.updated",
          threadId: childThreadId,
        } as unknown as OrchestrationV2DomainEvent);
        yield* Effect.yieldNow;
        yield* coordinator.drain;

        expect(harness.sentNotifications).toHaveLength(1);
        expect(harness.sentNotifications[0]?.threadId).toBe(parentThreadId);
        expect(harness.sentNotifications[0]?.body).toBe("Approval: wade");

        // Subagent finishes and parent completes -> deferred for 3s confirmation delay!
        const t2 = DateTime.makeUnsafe("2026-10-18T10:00:20.000Z");
        yield* TestClock.setTime(DateTime.toEpochMillis(t2));
        harness.threads.set(
          childThreadId,
          makeThreadShell({
            id: childThreadId,
            title: "Subagent",
            status: "completed",
            activityRunStatus: null,
            lineage: {
              rootThreadId: parentThreadId,
              parentThreadId,
              relationshipToParent: "subagent",
            },
            updatedAt: t2,
          }),
        );
        harness.threads.set(
          parentThreadId,
          makeThreadShell({
            id: parentThreadId,
            title: "Parent task",
            status: "completed",
            activityRunStatus: null,
            updatedAt: t2,
          }),
        );
        yield* PubSub.publish(harness.domainEvents, {
          type: "subagent.updated",
          threadId: childThreadId,
        } as unknown as OrchestrationV2DomainEvent);
        yield* PubSub.publish(harness.domainEvents, {
          type: "run.updated",
          threadId: parentThreadId,
          payload: { id: RunId.make("run-1"), status: "completed" },
        } as unknown as OrchestrationV2DomainEvent);
        yield* Effect.yieldNow;
        yield* coordinator.drain;

        // Still held during 3s confirmation window.
        expect(harness.sentNotifications).toHaveLength(1);

        // Advance past 3s confirmation -> completion alert fires!
        yield* TestClock.adjust("4 seconds");
        yield* coordinator.drain;
        expect(harness.sentNotifications).toHaveLength(2);
        expect(harness.sentNotifications[1]?.body).toBe("Done: wade");

        // Clear preexisting thread, advance 16 minutes -> 60s sweep prunes expired terminal row & ends idle Live Activity!
        harness.threads.delete(existingThreadId);
        yield* PubSub.publish(harness.domainEvents, {
          type: "thread.deleted",
          threadId: existingThreadId,
        } as unknown as OrchestrationV2DomainEvent);
        yield* Effect.yieldNow;
        yield* coordinator.drain;

        yield* TestClock.adjust("16 minutes");
        expect(harness.sentLiveActivities.some((la) => la.event === "end")).toBe(true);
      }).pipe(Effect.provide(harness.serviceLayer));
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "validates upstream URLs and handles connected, unauthorized, and unreachable syncs",
  () =>
    Effect.gen(function* () {
      const harness = yield* makeTestHarness();

      yield* Effect.gen(function* () {
        const coordinator = yield* CoordinatorService.CoordinatorService;

        // Self-linking rejected.
        const selfRes = yield* Effect.exit(
          coordinator.setUpstream({
            coordinatorEnvironmentId: localEnvId,
            coordinatorLabel: "Self",
            coordinatorUrl: "https://self.tailnet.ts.net",
            memberToken: "tok",
          }),
        );
        expect(Exit.isFailure(selfRes)).toBe(true);

        // Loopback URLs rejected.
        for (const badUrl of [
          "http://localhost:3773",
          "http://127.0.0.1:3773",
          "http://[::1]:3773",
          "http://0.0.0.0:3773",
        ]) {
          const res = yield* Effect.exit(
            coordinator.setUpstream({
              coordinatorEnvironmentId: memberEnvId,
              coordinatorLabel: "Hub",
              coordinatorUrl: badUrl,
              memberToken: "tok",
            }),
          );
          expect(Exit.isFailure(res)).toBe(true);
        }

        // Enable hub first, then setUpstream must turn off local hub role.
        yield* coordinator.setRole({ enabled: true });

        // 401 -> unauthorized.
        harness.setNextOutboundStatus(401);
        const unauth = yield* coordinator.setUpstream({
          coordinatorEnvironmentId: memberEnvId,
          coordinatorLabel: "Hub",
          coordinatorUrl: "https://hub.tailnet.ts.net/",
          memberToken: "bad-tok",
        });
        expect(unauth.ok).toBe(false);
        expect(unauth.status).toBe("unauthorized");

        // Network failure -> unreachable.
        harness.setNextOutboundStatus("network-error");
        const unreach = yield* coordinator.setUpstream({
          coordinatorEnvironmentId: memberEnvId,
          coordinatorLabel: "Hub",
          coordinatorUrl: "https://hub.tailnet.ts.net/",
          memberToken: "tok",
        });
        expect(unreach.ok).toBe(false);
        expect(unreach.status).toBe("unreachable");

        // 200 -> connected.
        harness.setNextOutboundStatus(200);
        const connected = yield* coordinator.setUpstream({
          coordinatorEnvironmentId: memberEnvId,
          coordinatorLabel: "Hub",
          coordinatorUrl: "https://hub.tailnet.ts.net/",
          memberToken: "good-tok",
        });
        expect(connected).toEqual({ ok: true, status: "connected" });

        const state = yield* coordinator.getState;
        expect(state.role).toBe("member");
        expect(state.upstream?.status).toBe("connected");
        expect(state.upstream?.coordinatorUrl).toBe("https://hub.tailnet.ts.net");
        expect(harness.outboundRequests.at(-1)?.authorization).toBe("Bearer good-tok");

        const summaries = yield* SpaceSummaries.SpaceSummaries;
        const agent = {
          threadId: ThreadId.make("a"),
          runId: RunId.make("run-1"),
          state: "working",
        } as const;
        expect(yield* summaries.excerpt({ agent, coordinatorEnvironmentId: localEnvId })).toEqual({
          text: null,
        });
        expect(yield* summaries.excerpt({ agent, coordinatorEnvironmentId: memberEnvId })).toEqual({
          text: "Reviewing a",
        });

        // Clear upstream -> standalone.
        yield* coordinator.clearUpstream;
        const standalone = yield* coordinator.getState;
        expect(standalone.role).toBe("standalone");
        expect(standalone.upstream).toBeNull();
        expect(yield* summaries.excerpt({ agent, coordinatorEnvironmentId: memberEnvId })).toEqual({
          text: null,
        });
      }).pipe(Effect.provide(Layer.merge(harness.serviceLayer, harness.summariesLayer)));
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "exposes coordinator HTTP endpoints with scope, member bearer and summary isolation checks",
  () =>
    Effect.gen(function* () {
      const harness = yield* makeTestHarness();
      let grantedScopes: ReadonlyArray<AuthEnvironmentScope> = [
        AuthOrchestrationReadScope,
        AuthAccessWriteScope,
      ];

      const authLayer = Layer.succeed(
        EnvironmentAuthenticatedAuth,
        EnvironmentAuthenticatedAuth.of((effect) =>
          Effect.suspend(() =>
            Effect.provideService(
              effect,
              EnvironmentAuthenticatedPrincipal,
              EnvironmentAuthenticatedPrincipal.of({
                sessionId: AuthSessionId.make("sess-1"),
                method: "bearer-access-token",
                scopes: new Set<AuthEnvironmentScope>(grantedScopes),
                subject: "mobile",
              }),
            ),
          ),
        ),
      );

      const routerLayer = HttpApiBuilder.layer(CoordinatorTestApi).pipe(
        Layer.provide(CoordinatorHttp.layer),
        Layer.provide(harness.summariesLayer),
        Layer.provide(authLayer),
        Layer.provide(harness.serviceLayer),
        Layer.provide(Etag.layerWeak),
        Layer.provide(HttpPlatform.layer),
        Layer.provide(NodeServices.layer),
      );

      const { handler, dispose } = HttpRouter.toWebHandler(routerLayer, { disableLogger: true });

      try {
        // Read-only client can read state, but cannot setRole (403).
        grantedScopes = [AuthOrchestrationReadScope];
        const stateRes = yield* Effect.promise(() =>
          handler(new Request("http://localhost/api/coordinator/state")),
        );
        expect(stateRes.status).toBe(200);
        expect(decodeStateResponse(yield* Effect.promise(() => stateRes.json())).role).toBe(
          "standalone",
        );

        const forbiddenRole = yield* Effect.promise(() =>
          handler(
            new Request("http://localhost/api/coordinator/role", {
              method: "PUT",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ enabled: true }),
            }),
          ),
        );
        expect(forbiddenRole.status).toBe(403);

        const caption = (
          threadId: string,
          environmentId = localEnvId,
          runId = "run-1",
          locale?: string,
        ) =>
          Effect.promise(() =>
            handler(
              new Request("http://localhost/api/coordinator/space/summary", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({
                  environmentId,
                  agent: {
                    threadId,
                    runId,
                    state: threadId === "request" ? "attention" : "working",
                  },
                  excerpt: "Remote reply",
                  locale,
                  useModelReasoning: false,
                }),
              }),
            ),
          );
        expect((yield* caption("a")).status).toBe(403);
        // Grant write scope -> promote & invite member.
        grantedScopes = [AuthOrchestrationReadScope, AuthAccessWriteScope];
        const promoteRes = yield* Effect.promise(() =>
          handler(
            new Request("http://localhost/api/coordinator/role", {
              method: "PUT",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ enabled: true }),
            }),
          ),
        );
        expect(promoteRes.status).toBe(200);
        expect(decodeStateResponse(yield* Effect.promise(() => promoteRes.json())).role).toBe(
          "coordinator",
        );

        grantedScopes = [
          AuthOrchestrationReadScope,
          AuthAccessWriteScope,
          AuthOrchestrationOperateScope,
        ];
        const readCaption = (
          threadId: string,
          environmentId = localEnvId,
          runId = "run-1",
          locale?: string,
        ) =>
          caption(threadId, environmentId, runId, locale).pipe(
            Effect.flatMap((response) => Effect.promise(() => response.json())),
          );
        expect(yield* readCaption("a", memberEnvId)).toEqual({ text: null });
        expect(yield* readCaption("a", localEnvId, "stale")).toEqual({ text: null });
        expect(yield* readCaption("a")).toEqual({ text: "Step 1" });
        expect(yield* readCaption("a")).toEqual({ text: "Step 1" });
        expect(yield* readCaption("b")).toEqual({ text: "Step 2" });
        expect(yield* readCaption("request")).toEqual({ text: "Step 3" });
        expect(harness.prompts[0]).toContain("Reviewing a");
        expect(harness.prompts[0]).not.toContain("Remote reply");
        expect(harness.prompts[1]).toContain("Reviewing b");
        expect(harness.prompts[2]).toContain("Which branch?");
        expect(harness.prompts[2]).not.toContain("Reviewing request");

        const inviteRes = yield* Effect.promise(() =>
          handler(
            new Request("http://localhost/api/coordinator/members/invite", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({
                memberEnvironmentId: memberEnvId,
                memberLabel: "MacBook Pro",
              }),
            }),
          ),
        );
        expect(inviteRes.status).toBe(200);
        const { memberToken } = decodeInviteResponse(yield* Effect.promise(() => inviteRes.json()));

        expect(yield* readCaption("a", memberEnvId)).toEqual({ text: "Step 4" });
        expect(harness.prompts[3]).toContain("Remote reply");
        expect(yield* readCaption("narrator")).toEqual({ text: null });
        expect(yield* readCaption("bubble")).toEqual({ text: "I’m reviewing the bubble." });
        expect(yield* readCaption("a", localEnvId, "run-1", "en")).toEqual({ text: "Step 1" });
        expect(yield* readCaption("a", localEnvId, "run-1", "fr")).toEqual({ text: "Step 7" });
        expect(harness.prompts.at(-1)).toContain("French");
        expect(yield* readCaption("controller")).toEqual({ text: null });
        expect(yield* readCaption("controller", localEnvId, "run-1", "fr")).toEqual({
          text: "J’ai déployé le contrôleur.",
        });
        // Member ingestion routes reject missing/invalid bearer tokens with 401.
        const unauthActivity = yield* Effect.promise(() =>
          handler(
            new Request("http://localhost/api/coordinator/members/activity", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ threadId: "t-1", state: null }),
            }),
          ),
        );
        expect(unauthActivity.status).toBe(401);

        // Member ingestion routes succeed with valid bearer token.
        const nowIso = DateTime.formatIso(DateTime.nowUnsafe());
        const actRes = yield* Effect.promise(() =>
          handler(
            new Request("http://localhost/api/coordinator/members/activity", {
              method: "POST",
              headers: {
                "content-type": "application/json",
                authorization: `Bearer ${memberToken}`,
              },
              body: JSON.stringify({
                threadId: "t-1",
                state: makeMemberActivity({
                  environmentId: memberEnvId,
                  threadId: ThreadId.make("t-1"),
                  phase: "running",
                  updatedAt: nowIso,
                }),
              }),
            }),
          ),
        );
        expect(actRes.status).toBe(200);

        const usageRes = yield* Effect.promise(() =>
          handler(
            new Request("http://localhost/api/coordinator/members/usage", {
              method: "PUT",
              headers: {
                "content-type": "application/json",
                authorization: `Bearer ${memberToken}`,
              },
              body: JSON.stringify({
                providers: [makeProvider("claude", nowIso, 42)],
              }),
            }),
          ),
        );
        expect(usageRes.status).toBe(200);

        // Register device + Live Activity + read widget snapshot.
        const regDeviceRes = yield* Effect.promise(() =>
          handler(
            new Request("http://localhost/api/coordinator/devices", {
              method: "PUT",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({
                deviceId: "ios-http-1",
                label: "iPhone",
                platform: "ios",
                bundleId: "xyz.carlosdp.wade",
                apsEnvironment: "production",
                pushToken: "tok-1",
                preferences: DEFAULT_PREFS,
              }),
            }),
          ),
        );
        expect(regDeviceRes.status).toBe(200);

        const regLaRes = yield* Effect.promise(() =>
          handler(
            new Request("http://localhost/api/coordinator/live-activities", {
              method: "PUT",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({
                deviceId: "ios-http-1",
                activityPushToken: "la-tok-http",
              }),
            }),
          ),
        );
        expect(regLaRes.status).toBe(200);

        const widgetRes = yield* Effect.promise(() =>
          handler(new Request("http://localhost/api/coordinator/widget/snapshot?refreshLimits=0")),
        );
        expect(widgetRes.status).toBe(200);
        const widget = decodeWidgetSnapshot(yield* Effect.promise(() => widgetRes.json()));
        expect(widget.activities).toHaveLength(1);
        expect(
          widget.providers.some((p) => p.instanceId === ProviderInstanceId.make("claude")),
        ).toBe(true);

        // Revoke member & unregister device.
        const revokeRes = yield* Effect.promise(() =>
          handler(
            new Request(`http://localhost/api/coordinator/members/${memberEnvId}`, {
              method: "DELETE",
            }),
          ),
        );
        expect(revokeRes.status).toBe(200);

        const unregRes = yield* Effect.promise(() =>
          handler(
            new Request("http://localhost/api/coordinator/devices/ios-http-1", {
              method: "DELETE",
            }),
          ),
        );
        expect(unregRes.status).toBe(200);

        // Loopback upstream returns 400 invalid_request; valid upstream returns 200; delete clears.
        const badUpstreamRes = yield* Effect.promise(() =>
          handler(
            new Request("http://localhost/api/coordinator/upstream", {
              method: "PUT",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({
                coordinatorEnvironmentId: memberEnvId,
                coordinatorLabel: "Hub",
                coordinatorUrl: "http://127.0.0.1:3773",
                memberToken: "tok",
              }),
            }),
          ),
        );
        expect(badUpstreamRes.status).toBe(400);

        const okUpstreamRes = yield* Effect.promise(() =>
          handler(
            new Request("http://localhost/api/coordinator/upstream", {
              method: "PUT",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({
                coordinatorEnvironmentId: memberEnvId,
                coordinatorLabel: "Hub",
                coordinatorUrl: "https://hub.tailnet.ts.net",
                memberToken: "tok",
              }),
            }),
          ),
        );
        expect(okUpstreamRes.status).toBe(200);

        const clearRes = yield* Effect.promise(() =>
          handler(
            new Request("http://localhost/api/coordinator/upstream", {
              method: "DELETE",
            }),
          ),
        );
        expect(clearRes.status).toBe(200);
      } finally {
        yield* Effect.promise(() => dispose());
      }
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect("configures, verifies, uses, and clears a stored push notification relay", () =>
  Effect.gen(function* () {
    const harness = yield* makeTestHarness({ apnsConfigured: false });
    const service = yield* CoordinatorService.CoordinatorService.pipe(
      Effect.provide(harness.serviceLayer),
    );

    yield* service.setRole({ enabled: true });

    const initialState = yield* service.getState;
    expect(initialState.apnsConfigured).toBe(false);
    expect(initialState.apnsMode).toBe("none");
    expect(initialState.apnsRelay).toBeNull();

    // Rejected token does not persist.
    harness.setNextOutboundStatus(401);
    const rejected = yield* service.setApnsRelay({
      url: "https://push.carlosdp.xyz/setup",
      token: "bad-token",
    });
    expect(rejected.ok).toBe(false);
    expect(rejected.error).toContain("rejected");
    expect(rejected.state.apnsConfigured).toBe(false);
    expect(harness.outboundRequests.at(-1)).toMatchObject({
      method: "GET",
      url: "https://push.carlosdp.xyz/v1/auth/check",
      authorization: "Bearer bad-token",
    });

    // Valid token persists and enables APNs delivery via relay.
    harness.setNextOutboundStatus(200);
    const saved = yield* service.setApnsRelay({
      url: "https://push.carlosdp.xyz/setup",
      token: "good-token",
    });
    expect(saved.ok).toBe(true);
    expect(saved.state.apnsConfigured).toBe(true);
    expect(saved.state.apnsMode).toBe("relay");
    expect(saved.state.apnsRelay).toEqual({
      url: "https://push.carlosdp.xyz",
      source: "stored",
    });

    const reg = yield* service.registerDevice({
      deviceId: "ios-relay-1",
      label: "iPhone",
      platform: "ios",
      bundleId: "xyz.carlosdp.wade",
      apsEnvironment: "production",
      pushToken: "aabbccdd11223344aabbccdd11223344",
      preferences: DEFAULT_PREFS,
    });
    expect(reg.configured).toBe(true);

    // Clearing the relay disables APNs again.
    const cleared = yield* service.clearApnsRelay;
    expect(cleared.apnsConfigured).toBe(false);
    expect(cleared.apnsMode).toBe("none");
    expect(cleared.apnsRelay).toBeNull();
  }).pipe(Effect.provide(NodeServices.layer)),
);
