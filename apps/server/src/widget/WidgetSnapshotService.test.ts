import { type AuthEnvironmentScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import { AuthSessionId, EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ExecutionEnvironmentDescriptor } from "@t3tools/contracts/environment";
import {
  EnvironmentAuthenticatedAuth,
  EnvironmentAuthenticatedPrincipal,
  EnvironmentHttpApi,
  EnvironmentWidgetSnapshot,
} from "@t3tools/contracts/environmentHttp";
import type { OrchestrationProjectShell } from "@t3tools/contracts/orchestrationProject";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { UsageLimitSourceId } from "@t3tools/contracts/usageLimitSourceId";
import { expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Etag from "effect/http/Etag";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as HttpPlatform from "effect/http/HttpPlatform";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as NodeServices from "@effect/platform-node/NodeServices";

import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as UsageLimitSources from "../usage/UsageLimitSources.ts";
import * as WidgetHttp from "./http.ts";
import * as WidgetSnapshotService from "./WidgetSnapshotService.ts";

class WidgetTestApi extends HttpApi.make("environment").add(EnvironmentHttpApi.groups.widget) {}

const decodeSnapshot = Schema.decodeUnknownSync(Schema.toCodecJson(EnvironmentWidgetSnapshot));

const envId = EnvironmentId.make("env-tailscale-1");
const projectId = ProjectId.make("proj-1");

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

function makeProvider(checkedAt: string): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make("codex"),
    driver: ProviderDriverKind.make("codex"),
    enabled: true,
    installed: true,
    version: "1.0.0",
    status: "ready",
    auth: { status: "authenticated", email: "user@example.com" },
    checkedAt,
    models: [
      {
        slug: "gpt-5.4",
        name: "GPT-5.4",
        isCustom: false,
        capabilities: null,
      },
    ],
    slashCommands: [{ name: "help", description: "Help" }],
    skills: [],
    usageLimits: {
      checkedAt,
      windows: [
        {
          id: "session",
          kind: "session",
          label: "5 hours",
          usedPercent: 35,
          resetsAt: "2099-01-01T00:00:00.000Z",
        },
      ],
    },
  };
}

function buildTestHandler(input: {
  readonly scopes: ReadonlyArray<AuthEnvironmentScope>;
  readonly threads: ReadonlyArray<OrchestrationV2ThreadShell>;
  readonly onRefreshProviders?: () => Effect.Effect<void>;
  readonly onRefreshSources?: () => Effect.Effect<void>;
}) {
  const descriptor: ExecutionEnvironmentDescriptor = {
    environmentId: envId,
    label: "Mac Mini (Tailscale)",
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
  const checkedAt = "2026-10-18T10:00:00.000Z";

  const authLayer = Layer.succeed(
    EnvironmentAuthenticatedAuth,
    EnvironmentAuthenticatedAuth.of((effect) =>
      Effect.provideService(
        effect,
        EnvironmentAuthenticatedPrincipal,
        EnvironmentAuthenticatedPrincipal.of({
          sessionId: AuthSessionId.make("session-1"),
          method: "bearer-access-token",
          scopes: new Set<AuthEnvironmentScope>(input.scopes),
          subject: "mobile",
        }),
      ),
    ),
  );

  const widgetRouteLayer = HttpApiBuilder.layer(WidgetTestApi).pipe(
    Layer.provide(WidgetHttp.layer.pipe(Layer.provide(WidgetSnapshotService.layer))),
    Layer.provide(authLayer),
    Layer.provide(
      Layer.succeed(
        ServerEnvironment.ServerEnvironment,
        ServerEnvironment.ServerEnvironment.of({
          getEnvironmentId: Effect.succeed(envId),
          getDescriptor: Effect.succeed(descriptor),
        }),
      ),
    ),
    Layer.provide(
      Layer.succeed(ThreadManagementService.ThreadManagementService, {
        getShellSnapshot: () =>
          Effect.succeed({
            schemaVersion: 2,
            snapshotSequence: 1,
            threads: input.threads,
            archivedThreads: [],
          }),
      } as unknown as ThreadManagementService.ThreadManagementService["Service"]),
    ),
    Layer.provide(
      Layer.succeed(ProjectStore.ProjectStoreV2, {
        listShells: () => Effect.succeed([project]),
      } as unknown as ProjectStore.ProjectStoreV2["Service"]),
    ),
    Layer.provide(
      Layer.succeed(ProviderRegistry.ProviderRegistry, {
        getProviders: Effect.succeed([makeProvider(checkedAt)]),
        refreshUsageLimits: () => input.onRefreshProviders?.() ?? Effect.void,
      } as unknown as ProviderRegistry.ProviderRegistry["Service"]),
    ),
    Layer.provide(
      Layer.succeed(UsageLimitSources.UsageLimitSources, {
        current: Effect.succeed([
          {
            id: UsageLimitSourceId.make("hub"),
            kind: "cliproxy" as const,
            label: "Hub",
            checkedAt,
            accounts: [],
          },
        ]),
        refresh: input.onRefreshSources?.() ?? Effect.void,
      } as unknown as UsageLimitSources.UsageLimitSources["Service"]),
    ),
    Layer.provide(Etag.layerWeak),
    Layer.provide(HttpPlatform.layer),
    Layer.provide(NodeServices.layer),
  );

  return HttpRouter.toWebHandler(widgetRouteLayer, { disableLogger: true });
}

it.effect("returns compact agent activity and provider limits for authorized sessions", () =>
  Effect.gen(function* () {
    const now = DateTime.nowUnsafe();
    const oldCompleted = DateTime.subtract(now, { minutes: 45 });
    let providerRefreshes = 0;
    let sourceRefreshes = 0;

    const { handler, dispose } = buildTestHandler({
      scopes: [AuthOrchestrationReadScope],
      threads: [
        makeThreadShell({
          id: ThreadId.make("thread-working"),
          title: "Fix widgets",
          status: "running",
          updatedAt: now,
        }),
        makeThreadShell({
          id: ThreadId.make("thread-old-done"),
          title: "Old finished task",
          status: "completed",
          updatedAt: oldCompleted,
        }),
      ],
      onRefreshProviders: () =>
        Effect.sync(() => {
          providerRefreshes += 1;
        }),
      onRefreshSources: () =>
        Effect.sync(() => {
          sourceRefreshes += 1;
        }),
    });

    try {
      const response = yield* Effect.promise(() =>
        handler(new Request("http://localhost/api/widget/snapshot?refreshLimits=1")),
      );
      expect(response.status).toBe(200);
      const snapshot = decodeSnapshot(yield* Effect.promise(() => response.json()));
      expect(snapshot.environmentId).toBe(envId);
      expect(snapshot.environmentLabel).toBe("Mac Mini (Tailscale)");
      expect(snapshot.activities).toHaveLength(1);
      expect(snapshot.activities[0]).toMatchObject({
        threadId: ThreadId.make("thread-working"),
        projectTitle: "wade",
        threadTitle: "Fix widgets",
        phase: "running",
        deepLink: `/threads/${envId}/thread-working`,
      });
      // Heavy catalog fields are stripped to keep background payloads small.
      expect(snapshot.providers[0]?.models).toEqual([]);
      expect(snapshot.providers[0]?.slashCommands).toEqual([]);
      expect(snapshot.providers[0]?.usageLimits?.windows[0]?.usedPercent).toBe(35);
      expect(snapshot.usageLimitSources).toHaveLength(1);
      expect(providerRefreshes).toBe(1);
      expect(sourceRefreshes).toBe(1);
    } finally {
      yield* Effect.promise(() => dispose());
    }
  }),
);

it.effect("rejects callers without orchestration:read scope", () =>
  Effect.gen(function* () {
    const { handler, dispose } = buildTestHandler({
      scopes: [],
      threads: [],
    });

    try {
      const response = yield* Effect.promise(() =>
        handler(new Request("http://localhost/api/widget/snapshot")),
      );
      expect(response.status).toBe(403);
    } finally {
      yield* Effect.promise(() => dispose());
    }
  }),
);
