import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  AGENT_ACTIVITY_MAX_ROWS,
  agentAwarenessPhasePriority,
  aggregateAgentAwarenessStates,
  projectThreadsToAgentAwarenessStates,
  type AgentActivityAggregateRow,
  type AgentActivityAggregateState,
  type AgentAwarenessState,
  type ProjectableAwarenessThread,
} from "@t3tools/shared/agentAwareness";

import { mSource, msg } from "gt-react-native";

import type { AgentActivityWidgetSource } from "./agentActivityWidgetTimeline";

export interface LocalAgentActivityEnvironmentInput {
  readonly environmentId: EnvironmentId;
  readonly projects: ReadonlyArray<{ readonly id: string; readonly title: string }>;
  readonly threads: ReadonlyArray<ProjectableAwarenessThread>;
}

export function buildLocalAgentActivityAggregate(
  environments: ReadonlyArray<LocalAgentActivityEnvironmentInput>,
  nowMs: number,
): AgentActivityAggregateState | null {
  const states: AgentAwarenessState[] = [];
  for (const environment of environments) {
    states.push(
      ...projectThreadsToAgentAwarenessStates({
        environmentId: environment.environmentId,
        projects: environment.projects as ReadonlyArray<{
          readonly id: ProjectableAwarenessThread["projectId"];
          readonly title: string;
        }>,
        threads: environment.threads,
        nowMs,
      }),
    );
  }
  return aggregateAgentAwarenessStates(states, nowMs);
}

function isActivePhase(phase: AgentActivityAggregateRow["phase"]): boolean {
  return phase !== "completed" && phase !== "failed" && phase !== "stale";
}

export function mergeAgentActivityAggregates(input: {
  readonly local: AgentActivityAggregateState | null;
  readonly localEnvironmentIds: ReadonlySet<EnvironmentId>;
  readonly relay: AgentActivityAggregateState | null;
}): AgentActivityAggregateState | null {
  const localRows = input.local?.activities ?? [];
  const relayRows = (input.relay?.activities ?? []).filter(
    (row) => !input.localEnvironmentIds.has(row.environmentId),
  );
  if (relayRows.length === 0) {
    return input.local;
  }
  if (localRows.length === 0 && input.localEnvironmentIds.size === 0) {
    return input.relay;
  }

  const combined = [...localRows, ...relayRows];
  const activeRows = combined
    .filter((row) => isActivePhase(row.phase))
    .sort(
      (a, b) =>
        agentAwarenessPhasePriority(a.phase) - agentAwarenessPhasePriority(b.phase) ||
        b.updatedAt.localeCompare(a.updatedAt),
    );
  const terminalRows = combined
    .filter((row) => row.phase === "completed" || row.phase === "failed")
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  if (activeRows.length === 0) {
    const newest = terminalRows[0];
    if (!newest) return null;
    return {
      title: "Wade",
      subtitle:
        newest.phase === "failed"
          ? mSource(msg("Agent work failed"))
          : mSource(msg("Agent work completed")),
      activeCount: 0,
      updatedAt: newest.updatedAt,
      activities: terminalRows.slice(0, AGENT_ACTIVITY_MAX_ROWS),
    };
  }

  const displayed = [...activeRows.slice(0, AGENT_ACTIVITY_MAX_ROWS), ...terminalRows].slice(
    0,
    AGENT_ACTIVITY_MAX_ROWS,
  );
  const localActiveCount = input.local?.activeCount ?? 0;
  const relayOnlyActiveCount = relayRows.filter((row) => isActivePhase(row.phase)).length;
  const updatedAt = [...activeRows, ...terminalRows].reduce((latest, row) =>
    row.updatedAt.localeCompare(latest.updatedAt) > 0 ? row : latest,
  ).updatedAt;

  return {
    title: "Wade",
    subtitle: mSource(msg("Agent work in progress")),
    activeCount: Math.max(localActiveCount + relayOnlyActiveCount, activeRows.length),
    updatedAt,
    activities: displayed,
  };
}

export function resolveAgentActivityWidgetSource(input: {
  readonly hasEnabledEnvironments: boolean;
  readonly hasLiveLocalEnvironments: boolean;
  readonly isConnecting: boolean;
  readonly localAggregate: AgentActivityAggregateState | null;
  readonly localEnvironmentIds: ReadonlySet<EnvironmentId>;
  readonly relaySource: AgentActivityWidgetSource | null;
}): AgentActivityWidgetSource | null {
  const relayAggregate =
    input.relaySource?.kind === "snapshot" ? input.relaySource.aggregate : null;

  if (input.hasLiveLocalEnvironments || input.relaySource?.kind === "snapshot") {
    return {
      kind: "snapshot",
      aggregate: mergeAgentActivityAggregates({
        local: input.localAggregate,
        localEnvironmentIds: input.localEnvironmentIds,
        relay: relayAggregate,
      }),
    };
  }

  if (input.hasEnabledEnvironments) {
    if (input.isConnecting || input.relaySource?.kind === "loading") {
      return { kind: "loading" };
    }
    if (input.relaySource?.kind === "unavailable") {
      return input.relaySource;
    }
    // Keep the last published timeline (e.g. from a background refresh) while offline.
    return null;
  }

  if (input.relaySource !== null && input.relaySource.kind !== "signed-out") {
    return input.relaySource;
  }

  return { kind: "no-environments" };
}
