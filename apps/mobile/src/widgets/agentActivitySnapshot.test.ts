import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { AgentActivityAggregateState } from "@t3tools/shared/agentAwareness";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import {
  buildLocalAgentActivityAggregate,
  mergeAgentActivityAggregates,
  resolveAgentActivityWidgetSource,
} from "./agentActivitySnapshot";

const nowMs = Date.parse("2026-10-18T10:00:00.000Z");
const nowUtc = DateTime.makeUnsafe("2026-10-18T10:00:00.000Z");
const envDirect = EnvironmentId.make("env-tailscale");
const envRelay = EnvironmentId.make("env-relay");
const projectId = ProjectId.make("proj-1");

function threadShell(
  overrides: Partial<OrchestrationV2ThreadShell> & {
    readonly id: ThreadId;
    readonly title: string;
    readonly status: OrchestrationV2ThreadShell["status"];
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
    createdAt: nowUtc,
    updatedAt: nowUtc,
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    lastVisitedAt: null,
    deletedAt: null,
    ...overrides,
  };
}

describe("agentActivitySnapshot", () => {
  it("reserves all ten roster slots for active work and counts overflow", () => {
    const aggregate = buildLocalAgentActivityAggregate(
      [
        {
          environmentId: envDirect,
          projects: [{ id: projectId, title: "wade" }],
          threads: [
            threadShell({ id: ThreadId.make("recent"), title: "Recent", status: "completed" }),
            ...Array.from({ length: 14 }, (_, index) =>
              threadShell({
                id: ThreadId.make("run-" + index),
                title: "Run " + index,
                status: "running",
              }),
            ),
          ],
        },
      ],
      nowMs,
    );
    expect(aggregate?.activeCount).toBe(14);
    expect(aggregate?.activities).toHaveLength(10);
    expect(aggregate?.activities.every((row) => row.phase === "running")).toBe(true);
  });

  it("projects active and recently finished threads directly from Tailscale environments", () => {
    const aggregate = buildLocalAgentActivityAggregate(
      [
        {
          environmentId: envDirect,
          projects: [{ id: projectId, title: "wade" }],
          threads: [
            threadShell({
              id: ThreadId.make("t-run"),
              title: "Implement widgets",
              status: "running",
            }),
            threadShell({
              id: ThreadId.make("t-done"),
              title: "Shipped fix",
              status: "completed",
              updatedAt: DateTime.makeUnsafe("2026-10-18T09:55:00.000Z"),
            }),
            threadShell({
              id: ThreadId.make("t-stale-done"),
              title: "Yesterday task",
              status: "completed",
              updatedAt: DateTime.makeUnsafe("2026-10-17T09:55:00.000Z"),
            }),
          ],
        },
      ],
      nowMs,
    );

    expect(aggregate).not.toBeNull();
    expect(aggregate?.activeCount).toBe(1);
    expect(aggregate?.activities.map((row) => [row.threadId, row.phase, row.status])).toEqual([
      ["t-run", "running", "Working"],
      ["t-done", "completed", "Done"],
    ]);
  });

  it("lets live local environments override relay rows while keeping relay-only environments", () => {
    const local: AgentActivityAggregateState = {
      title: "Wade",
      subtitle: "Agent work in progress",
      activeCount: 1,
      updatedAt: "2026-10-18T10:00:00.000Z",
      activities: [
        {
          environmentId: envDirect,
          threadId: ThreadId.make("t-local"),
          projectTitle: "wade",
          threadTitle: "Fresh local state",
          modelTitle: "gpt-5.4",
          phase: "running",
          status: "Working",
          updatedAt: "2026-10-18T10:00:00.000Z",
          deepLink: `/threads/${envDirect}/t-local`,
        },
      ],
    };
    const relay: AgentActivityAggregateState = {
      title: "Wade",
      subtitle: "Agent work in progress",
      activeCount: 2,
      updatedAt: "2026-10-18T09:59:00.000Z",
      activities: [
        {
          environmentId: envDirect,
          threadId: ThreadId.make("t-stale-relay"),
          projectTitle: "wade",
          threadTitle: "Stale relay copy",
          modelTitle: "gpt-5.4",
          phase: "running",
          status: "Working",
          updatedAt: "2026-10-18T09:58:00.000Z",
          deepLink: `/threads/${envDirect}/t-stale-relay`,
        },
        {
          environmentId: envRelay,
          threadId: ThreadId.make("t-remote"),
          projectTitle: "cloud",
          threadTitle: "Needs approval",
          modelTitle: "claude",
          phase: "waiting_for_approval",
          status: "Approval",
          updatedAt: "2026-10-18T09:59:00.000Z",
          deepLink: `/threads/${envRelay}/t-remote`,
        },
      ],
    };

    const merged = mergeAgentActivityAggregates({
      local,
      localEnvironmentIds: new Set([envDirect]),
      relay,
    });

    expect(merged?.activeCount).toBe(2);
    expect(merged?.activities.map((row) => row.threadId)).toEqual(["t-remote", "t-local"]);
  });

  it("never falls back to T3 Connect sign-in prompt when Tailscale environments are configured", () => {
    const liveSource = resolveAgentActivityWidgetSource({
      hasEnabledEnvironments: true,
      hasLiveLocalEnvironments: true,
      isConnecting: false,
      localAggregate: null,
      localEnvironmentIds: new Set([envDirect]),
      relaySource: { kind: "signed-out" },
    });
    expect(liveSource).toEqual({ kind: "snapshot", aggregate: null });

    // When offline with configured environments, return null to keep the last published snapshot.
    const offlineSource = resolveAgentActivityWidgetSource({
      hasEnabledEnvironments: true,
      hasLiveLocalEnvironments: false,
      isConnecting: false,
      localAggregate: null,
      localEnvironmentIds: new Set(),
      relaySource: { kind: "signed-out" },
    });
    expect(offlineSource).toBeNull();

    const emptySource = resolveAgentActivityWidgetSource({
      hasEnabledEnvironments: false,
      hasLiveLocalEnvironments: false,
      isConnecting: false,
      localAggregate: null,
      localEnvironmentIds: new Set(),
      relaySource: { kind: "signed-out" },
    });
    expect(emptySource).toEqual({ kind: "no-environments" });
  });
});
