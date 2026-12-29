import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  isListedThreadLineage,
  isProviderNativeSubagentThread,
  type OrchestrationV2ThreadShell,
} from "@t3tools/contracts/orchestrationV2";
import type { Project } from "@t3tools/contracts/project";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";

import { leadAvatar } from "./leadAvatar.ts";
import {
  backgroundWorkHoldsCompletion,
  backgroundWorkNeedsUserAction,
  monitorHoldsWakeCompletion,
} from "./orchestrationV2PendingBackgroundWork.ts";

export type AgentAwarenessPhase =
  | "starting"
  | "running"
  | "waiting_for_approval"
  | "waiting_for_input"
  | "completed"
  | "failed"
  | "stale";

export interface SubagentRequestAwareness {
  /** Stable for one wait, so each wait alerts once. */
  readonly requestId: string;
  /** The child's own update time, which moves whenever its request changes. */
  readonly updatedAt: DateTime.Utc;
  /** A card only the user can answer, rather than an approval. */
  readonly waitsForInput?: boolean;
}

/**
 * Turn items that can start or end a subagent's user-only wait: its secret or link card,
 * or a user message that moves past a link card. Filters that drop subagent transcript
 * updates must keep these, or the parent's "Input needed" never appears or never clears.
 */
export const turnItemCanChangeUserWait = (item: { readonly type: string }) =>
  item.type === "secret_request" || item.type === "link_request" || item.type === "user_message";

/**
 * A link card still asks the user after the run that posted it ends. So does a background agent
 * that waits for an approval.
 */
export function requestOutlivesRun(
  thread: Pick<OrchestrationV2ThreadShell, "pendingRuntimeRequest" | "runningSubagentCount">,
): boolean {
  const request = thread.pendingRuntimeRequest;
  if (request === null) return false;
  return (
    request.userOnly === true ||
    (request.kind !== "user_input" && (thread.runningSubagentCount ?? 0) > 0)
  );
}

/**
 * What a T3 subagent or side chat waits on the user for, keyed so each wait alerts once. The
 * coordinator answers child questions, but not user-only cards. A wait only the user can end
 * has no card and outlives the run, so it skips the live-run gate; it is all a side chat sends.
 */
export function subagentUserWait(
  thread: Pick<
    OrchestrationV2ThreadShell,
    | "activityRunStatus"
    | "creationSource"
    | "lineage"
    | "pendingBackgroundTasks"
    | "pendingRuntimeRequest"
    | "runningSubagentCount"
  >,
): { readonly id: string; readonly waitsForInput: boolean } | null {
  const subagent =
    thread.lineage.relationshipToParent === "subagent" && !isProviderNativeSubagentThread(thread);
  if (!subagent && thread.lineage.sideChat !== true) return null;
  const request = thread.pendingRuntimeRequest;
  if (
    subagent &&
    request !== null &&
    request.kind !== "auth_refresh" &&
    (request.kind !== "user_input" || request.userOnly === true) &&
    // The activity run stays set when a follow-up is queued behind a blocked run.
    (thread.activityRunStatus != null || requestOutlivesRun(thread))
  ) {
    return { id: request.id, waitsForInput: request.kind === "user_input" };
  }
  // The newest mark wins, ties by task id, so roster order never changes the wait. The mark time
  // is in the id so a re-mark alerts again; undated marks keep their older id.
  let task: { readonly taskId: string; readonly at: string } | null = null;
  for (const candidate of thread.pendingBackgroundTasks ?? []) {
    if (candidate.needsUserAction !== true) continue;
    const at = candidate.needsUserActionAt ?? "";
    if (task === null || at > task.at || (at === task.at && candidate.taskId > task.taskId)) {
      task = { taskId: candidate.taskId, at };
    }
  }
  if (task === null) return null;
  return {
    id: task.at === "" ? `background:${task.taskId}` : `background:${task.taskId}@${task.at}`,
    waitsForInput: true,
  };
}

export interface AgentAwarenessState {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly projectTitle: string;
  readonly threadTitle: string;
  readonly phase: AgentAwarenessPhase;
  readonly headline: string;
  readonly detail?: string;
  readonly modelTitle: string;
  readonly updatedAt: string;
  readonly deepLink: string;
}

export function buildAgentAwarenessDeepLink(input: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}): string {
  return `/threads/${encodeURIComponent(input.environmentId)}/${encodeURIComponent(input.threadId)}`;
}

export interface ProjectThreadAwarenessV2Input {
  readonly environmentId: EnvironmentId;
  readonly project: Pick<Project, "title">;
  readonly thread: Pick<
    OrchestrationV2ThreadShell,
    | "activityRunStatus"
    | "delegatedFrom"
    | "id"
    | "lineage"
    | "latestRunBackgroundWake"
    | "latestRunQuiet"
    | "latestRunStopRequested"
    | "modelSelection"
    | "pendingBackgroundTasks"
    | "pendingRuntimeRequest"
    | "settledOverride"
    | "status"
    | "title"
    | "updatedAt"
  >;
  /** What a live subagent below this thread is waiting on the user for. */
  readonly pendingSubagentRequest?: SubagentRequestAwareness | null;
}

export function projectThreadAwarenessV2(
  input: ProjectThreadAwarenessV2Input,
): AgentAwarenessState | null {
  const { environmentId, project, thread } = input;
  // A task delegated from another machine has root lineage on the worker.
  if (thread.delegatedFrom != null) return null;
  const sideChat = thread.lineage.sideChat === true;
  if (!sideChat && !isListedThreadLineage(thread.lineage)) return null;
  const subagentRequest = input.pendingSubagentRequest ?? null;
  const phase = resolveThreadAwarenessPhaseV2(thread, subagentRequest);
  if (phase === null) {
    return null;
  }
  // A side chat only announces its result; its waits reach the user through its parent.
  if (sideChat && phase !== "completed" && phase !== "failed") return null;
  // A stopped run, or a scheduled check that said nothing, has no result to announce.
  if (
    phase === "completed" &&
    (thread.latestRunStopRequested === true || thread.latestRunQuiet === true)
  ) {
    return null;
  }
  // Resolve the phase first so live or waiting work stays visible after settlement.
  const runStatus = thread.activityRunStatus ?? thread.status;
  if (
    thread.settledOverride === "settled" &&
    (phase === "completed" ||
      phase === "failed" ||
      (phase === "running" && runStatus === "completed")) &&
    !backgroundWorkHoldsCompletion(thread.pendingBackgroundTasks ?? [])
  ) {
    return null;
  }
  const detail =
    phase === "completed"
      ? "Review the completed task."
      : phase === "failed"
        ? "The agent run failed."
        : undefined;
  return {
    environmentId,
    threadId: thread.id,
    projectTitle: project.title,
    threadTitle: thread.title,
    phase,
    headline: headlineForPhase(phase),
    ...(detail === undefined ? {} : { detail }),
    modelTitle: thread.modelSelection.model,
    // A child's request leaves the parent's own timestamp alone. Alerts are
    // keyed by phase and time, so a second wait needs the child's time.
    updatedAt: DateTime.formatIso(
      subagentRequest === null
        ? thread.updatedAt
        : DateTime.max(thread.updatedAt, subagentRequest.updatedAt),
    ),
    deepLink: buildAgentAwarenessDeepLink({ environmentId, threadId: thread.id }),
  };
}

function resolveThreadAwarenessPhaseV2(
  thread: ProjectThreadAwarenessV2Input["thread"],
  subagentRequest: SubagentRequestAwareness | null,
): AgentAwarenessPhase | null {
  if (thread.pendingRuntimeRequest?.kind === "user_input") return "waiting_for_input";
  if (
    thread.pendingRuntimeRequest !== null &&
    thread.pendingRuntimeRequest.kind !== "auth_refresh"
  ) {
    return "waiting_for_approval";
  }
  if (backgroundWorkNeedsUserAction(thread.pendingBackgroundTasks ?? [])) {
    return "waiting_for_input";
  }
  // The parent can finish its own turn while a delegated child keeps working,
  // so a child's request outranks the parent's run status.
  if (subagentRequest !== null) {
    return subagentRequest.waitsForInput === true ? "waiting_for_input" : "waiting_for_approval";
  }
  switch (thread.activityRunStatus ?? thread.status) {
    case "preparing":
    case "starting":
      return "starting";
    case "running":
    case "waiting":
      return "running";
    case "completed":
      return backgroundWorkHoldsCompletion(thread.pendingBackgroundTasks ?? []) ||
        monitorHoldsWakeCompletion(thread)
        ? "running"
        : "completed";
    case "failed":
      return "failed";
    case "idle":
    case "queued":
    case "interrupted":
    case "cancelled":
    case "rolled_back":
      return null;
  }
}

function headlineForPhase(phase: AgentAwarenessPhase): string {
  switch (phase) {
    case "starting":
      return "Starting agent";
    case "running":
      return "Agent is working";
    case "waiting_for_approval":
      return "Approval needed";
    case "waiting_for_input":
      return "Waiting for input";
    case "completed":
      return "Agent finished";
    case "failed":
      return "Agent failed";
    case "stale":
      return "Update delayed";
  }
}

const AGENT_ACTIVITY_TERMINAL_DISPLAY_TTL_MS = 15 * 60_000;
export const AGENT_ACTIVITY_MAX_ROWS = 10;

const MAX_SUMMARY_TEXT_LENGTH = 120;
const MAX_STATUS_TEXT_LENGTH = 40;
const MAX_DEEP_LINK_LENGTH = 512;

export interface AgentActivityAggregateRow {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly projectTitle: string;
  readonly threadTitle: string;
  readonly modelTitle: string;
  readonly phase: AgentAwarenessPhase;
  readonly status: string;
  readonly updatedAt: string;
  readonly deepLink: string;
}

export interface AgentActivityAggregateState {
  readonly title: string;
  readonly subtitle: string;
  readonly activeCount: number;
  readonly updatedAt: string;
  readonly activities: ReadonlyArray<AgentActivityAggregateRow>;
}

function statusForAgentAwarenessPhase(phase: AgentAwarenessPhase): string {
  switch (phase) {
    case "waiting_for_approval":
      return "Approval";
    case "waiting_for_input":
      return "Input";
    case "completed":
      return "Done";
    case "failed":
      return "Failed";
    case "starting":
      return "Connecting";
    case "running":
      return "Working";
    case "stale":
      return "Waiting";
  }
}

export function agentAwarenessPhasePriority(phase: AgentAwarenessPhase): number {
  if (phase === "waiting_for_approval" || phase === "waiting_for_input") return 0;
  if (phase === "failed") return 1;
  if (phase === "starting" || phase === "running") return 2;
  return 3;
}

function isTerminalAgentAwarenessPhase(phase: AgentAwarenessPhase): boolean {
  return phase === "completed" || phase === "failed";
}

function truncateWidgetText(value: string, maxLength: number): string {
  const trimmed = value.trim();
  if (trimmed.length <= maxLength) {
    return trimmed;
  }
  return (
    trimmed
      .slice(0, maxLength - 3)
      .replace(/[\uD800-\uDBFF]$/, "")
      .trimEnd() + "..."
  );
}

function sanitizeWidgetDeepLink(value: string): string {
  const trimmed = value.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) {
    return "/";
  }
  return truncateWidgetText(trimmed, MAX_DEEP_LINK_LENGTH);
}

// Expo double-encodes props in ActivityKit’s 4 KB envelope. Older Swift decoders require
// the unused string keys. Keep the priority link even when the others cannot fit.
export function liveActivityRows(
  rows: ReadonlyArray<
    Omit<AgentActivityAggregateRow, "environmentId" | "threadId"> & { readonly threadId: string }
  >,
  titleLength: number,
  priorityLinkOnly: boolean,
) {
  const active = rows.filter((row) => !isTerminalAgentAwarenessPhase(row.phase));
  const shown = (active.length ? active : rows).slice(0, AGENT_ACTIVITY_MAX_ROWS);
  return shown.map((row, index) => ({
    leadAvatar: leadAvatar(row.threadId),
    environmentId: "",
    threadId: "",
    updatedAt: "",
    modelTitle: shown.length === 1 ? truncateWidgetText(row.modelTitle, titleLength) : "",
    projectTitle: shown.length <= 3 ? truncateWidgetText(row.projectTitle, titleLength) : "",
    threadTitle: truncateWidgetText(row.threadTitle, titleLength),
    phase: row.phase,
    status: truncateWidgetText(row.status, MAX_STATUS_TEXT_LENGTH),
    deepLink: index === 0 || !priorityLinkOnly ? sanitizeWidgetDeepLink(row.deepLink) : "",
  }));
}

function isRecentTerminalState(state: AgentAwarenessState, nowMs: number): boolean {
  if (!isTerminalAgentAwarenessPhase(state.phase)) {
    return false;
  }
  const updatedAtMs = Option.match(DateTime.make(state.updatedAt), {
    onNone: () => Number.NaN,
    onSome: (dt) => dt.epochMilliseconds,
  });
  return (
    Number.isFinite(updatedAtMs) && nowMs - updatedAtMs <= AGENT_ACTIVITY_TERMINAL_DISPLAY_TTL_MS
  );
}

function toAggregateRow(state: AgentAwarenessState): AgentActivityAggregateRow {
  return {
    environmentId: state.environmentId,
    threadId: state.threadId,
    projectTitle: truncateWidgetText(state.projectTitle, MAX_SUMMARY_TEXT_LENGTH),
    threadTitle: truncateWidgetText(state.threadTitle, MAX_SUMMARY_TEXT_LENGTH),
    modelTitle: truncateWidgetText(state.modelTitle, MAX_SUMMARY_TEXT_LENGTH),
    phase: state.phase,
    status: truncateWidgetText(statusForAgentAwarenessPhase(state.phase), MAX_STATUS_TEXT_LENGTH),
    updatedAt: state.updatedAt,
    deepLink: sanitizeWidgetDeepLink(state.deepLink),
  };
}

export function aggregateAgentAwarenessStates(
  states: ReadonlyArray<AgentAwarenessState>,
  nowMs: number,
): AgentActivityAggregateState | null {
  const activeStates = states.filter(
    (state) => !isTerminalAgentAwarenessPhase(state.phase) && state.phase !== "stale",
  );
  const recentTerminalStates = states
    .filter((state) => isRecentTerminalState(state, nowMs))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  if (activeStates.length === 0) {
    const newest = recentTerminalStates[0];
    if (!newest) {
      return null;
    }
    return {
      title: "Wade",
      subtitle: newest.phase === "failed" ? "Agent work failed" : "Agent work completed",
      activeCount: 0,
      updatedAt: newest.updatedAt,
      activities: recentTerminalStates.slice(0, AGENT_ACTIVITY_MAX_ROWS).map(toAggregateRow),
    };
  }

  const displayedStates = [
    ...[...activeStates]
      .sort(
        (a, b) =>
          agentAwarenessPhasePriority(a.phase) - agentAwarenessPhasePriority(b.phase) ||
          b.updatedAt.localeCompare(a.updatedAt),
      )
      .slice(0, AGENT_ACTIVITY_MAX_ROWS),
    ...recentTerminalStates,
  ].slice(0, AGENT_ACTIVITY_MAX_ROWS);
  const updatedAt = [...activeStates, ...recentTerminalStates].reduce((latest, state) =>
    state.updatedAt.localeCompare(latest.updatedAt) > 0 ? state : latest,
  ).updatedAt;

  return {
    title: "Wade",
    subtitle: "Agent work in progress",
    activeCount: activeStates.length,
    updatedAt,
    activities: displayedStates.map(toAggregateRow),
  };
}

export type ProjectableAwarenessThread = ProjectThreadAwarenessV2Input["thread"] &
  Pick<
    OrchestrationV2ThreadShell,
    | "archivedAt"
    | "creationSource"
    | "latestRunCompletedAt"
    | "projectId"
    | "runningSubagentCount"
    | "snoozedAt"
    | "snoozedUntil"
  >;

function isSnoozedCompletion(
  thread: ProjectableAwarenessThread,
  phase: AgentAwarenessPhase,
): boolean {
  if (phase !== "completed" || thread.latestRunCompletedAt == null || thread.snoozedUntil == null) {
    return false;
  }
  const completedAt = DateTime.toEpochMillis(thread.latestRunCompletedAt);
  if (thread.snoozedAt != null && completedAt < DateTime.toEpochMillis(thread.snoozedAt)) {
    return false;
  }
  return DateTime.toEpochMillis(thread.snoozedUntil) > completedAt;
}

export function projectThreadsToAgentAwarenessStates(input: {
  readonly environmentId: EnvironmentId;
  readonly projects: ReadonlyArray<Pick<Project, "id" | "title">>;
  readonly threads: ReadonlyArray<ProjectableAwarenessThread>;
  readonly nowMs: number;
}): ReadonlyArray<AgentAwarenessState> {
  const projectById = new Map(input.projects.map((project) => [project.id, project]));
  const subagentWaitByRoot = new Map<ThreadId, SubagentRequestAwareness>();

  for (const thread of input.threads) {
    if (thread.archivedAt !== null) continue;
    const wait = subagentUserWait(thread);
    if (!wait) continue;
    const candidate: SubagentRequestAwareness = {
      requestId: wait.id,
      updatedAt: thread.updatedAt,
      ...(wait.waitsForInput ? { waitsForInput: true } : {}),
    };
    const rootId = thread.lineage.rootThreadId;
    const existing = subagentWaitByRoot.get(rootId);
    if (
      existing === undefined ||
      DateTime.toEpochMillis(candidate.updatedAt) > DateTime.toEpochMillis(existing.updatedAt)
    ) {
      subagentWaitByRoot.set(rootId, candidate);
    }
  }

  const states: AgentAwarenessState[] = [];
  for (const thread of input.threads) {
    if (
      thread.archivedAt !== null ||
      (thread.lineage.sideChat !== true && !isListedThreadLineage(thread.lineage))
    ) {
      continue;
    }
    const project = projectById.get(thread.projectId);
    if (!project) continue;
    const state = projectThreadAwarenessV2({
      environmentId: input.environmentId,
      project,
      thread,
      pendingSubagentRequest: subagentWaitByRoot.get(thread.id) ?? null,
    });
    if (state === null || isSnoozedCompletion(thread, state.phase)) continue;
    if (isTerminalAgentAwarenessPhase(state.phase) && !isRecentTerminalState(state, input.nowMs)) {
      continue;
    }
    states.push(state);
  }
  return states;
}
