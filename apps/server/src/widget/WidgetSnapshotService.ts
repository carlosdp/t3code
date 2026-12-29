import type { EnvironmentWidgetSnapshot } from "@t3tools/contracts/environmentHttp";
import type { ServerProvider } from "@t3tools/contracts/server";
import { projectThreadsToAgentAwarenessStates } from "@t3tools/shared/agentAwareness";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as UsageLimitSources from "../usage/UsageLimitSources.ts";

// Keep provider limit refreshes well within iOS BGAppRefreshTask's ~30s total budget.
const WIDGET_LIMIT_REFRESH_TIMEOUT = "6 seconds";
const MAX_ACTIVITY_DETAIL_LENGTH = 160;
const REDACTED_FAILURE_DETAIL = "The agent run failed.";

export class WidgetSnapshotError extends Schema.TaggedError<WidgetSnapshotError>()(
  "WidgetSnapshotError",
  {
    operation: Schema.Literals(["read-threads", "read-projects"]),
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Failed to build widget snapshot (${this.operation}).`;
  }
}

export class WidgetSnapshotService extends Context.Service<
  WidgetSnapshotService,
  {
    readonly getSnapshot: (input: {
      readonly refreshLimits?: boolean;
    }) => Effect.Effect<EnvironmentWidgetSnapshot, WidgetSnapshotError>;
  }
>()("t3/widget/WidgetSnapshotService") {}

function compactProviderForWidget(provider: ServerProvider): ServerProvider {
  return {
    ...provider,
    models: [],
    slashCommands: [],
    skills: [],
  };
}

const make = Effect.gen(function* () {
  const serverEnvironment = yield* ServerEnvironment.ServerEnvironment;
  const threadManagement = yield* ThreadManagementService.ThreadManagementService;
  const projectStore = yield* ProjectStore.ProjectStoreV2;
  const providerRegistry = yield* ProviderRegistry.ProviderRegistry;
  const usageLimitSources = yield* UsageLimitSources.UsageLimitSources;

  const getSnapshot = Effect.fn("WidgetSnapshotService.getSnapshot")(function* (input: {
    readonly refreshLimits?: boolean;
  }): Effect.fn.Return<EnvironmentWidgetSnapshot, WidgetSnapshotError> {
    if (input.refreshLimits === true) {
      yield* Effect.all([usageLimitSources.refresh, providerRegistry.refreshUsageLimits()], {
        concurrency: "unbounded",
        discard: true,
      }).pipe(Effect.timeoutOption(WIDGET_LIMIT_REFRESH_TIMEOUT), Effect.ignore);
    }

    const [descriptor, shellSnapshot, projects, providers, sources, now] = yield* Effect.all(
      [
        serverEnvironment.getDescriptor,
        threadManagement
          .getShellSnapshot({ location: "active" })
          .pipe(
            Effect.mapError(
              (cause) => new WidgetSnapshotError({ operation: "read-threads", cause }),
            ),
          ),
        projectStore
          .listShells()
          .pipe(
            Effect.mapError(
              (cause) => new WidgetSnapshotError({ operation: "read-projects", cause }),
            ),
          ),
        providerRegistry.getProviders,
        usageLimitSources.current,
        DateTime.now,
      ],
      { concurrency: "unbounded" },
    );

    const nowMs = DateTime.toEpochMillis(now);
    const activities = projectThreadsToAgentAwarenessStates({
      environmentId: descriptor.environmentId,
      projects,
      threads: shellSnapshot.threads,
      nowMs,
    }).map((state) => {
      const { detail: rawDetail, ...rest } = state;
      const detail = (state.phase === "failed" ? REDACTED_FAILURE_DETAIL : rawDetail)
        ?.trim()
        .slice(0, MAX_ACTIVITY_DETAIL_LENGTH)
        .trim();
      return detail ? { ...rest, detail } : rest;
    });

    return {
      environmentId: descriptor.environmentId,
      environmentLabel: descriptor.label,
      activities,
      providers: providers.map(compactProviderForWidget),
      ...(sources.length > 0 ? { usageLimitSources: sources } : {}),
      checkedAt: DateTime.formatIso(now),
    };
  });

  return WidgetSnapshotService.of({ getSnapshot });
});

export const layer = Layer.effect(WidgetSnapshotService, make);
