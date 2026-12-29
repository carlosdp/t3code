import { formatCompactRelativeTime } from "@t3tools/client-runtime/relative-time";
import {
  threadFollowsConnection,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import { filterVisibleThreadListThreads } from "@t3tools/client-runtime/state/thread-list";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import {
  resolveThreadActivityTimestamp,
  sortActiveThreadsByOrderKey,
  sortPinnedThreadsByOrderKey,
} from "@t3tools/client-runtime/state/thread-sort";
import {
  hasUnseenCompletion,
  resolveThreadListRowStatus,
  resolveThreadRequest,
  type ThreadListStatus,
} from "@t3tools/client-runtime/state/thread-status";
import { isShownUnderParent } from "@t3tools/client-runtime/state/threads";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";

import type { MessageResolver } from "../../i18n/messages";
import { scopedProjectKey, scopedThreadKey } from "../../lib/scopedEntities";

export type SpaceTone = "approval" | "input" | "failed" | "done" | "working" | "idle";

export interface SpaceMember {
  readonly key: string;
  readonly thread: EnvironmentThreadShell;
  readonly state: "idle" | "working" | "attention" | "done";
  readonly status: ThreadListStatus;
  readonly tone: SpaceTone;
  readonly activity?: string;
}

export interface SpaceGroup {
  readonly key: string;
  readonly title: string;
  readonly projectTitle: string;
  readonly environmentLabel: string;
  readonly timeLabel: string;
  readonly lead: SpaceMember;
  readonly members: readonly SpaceMember[];
}

const EMPTY_MEMBERS: readonly SpaceMember[] = [];

function compareStrings(left: string, right: string) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function byCreation(left: SpaceMember, right: SpaceMember) {
  return (
    compareStrings(left.thread.createdAt, right.thread.createdAt) ||
    compareStrings(left.key, right.key)
  );
}

export function isSpaceCandidate(
  thread: EnvironmentThreadShell,
  deniedEnvironments: ReadonlySet<EnvironmentId>,
): boolean {
  return (
    thread.settledOverride !== "settled" &&
    thread.archivedAt === null &&
    thread.deletedAt === null &&
    thread.workflowRun == null &&
    thread.lineage.workflowStep !== true &&
    thread.lineage.commandMonitor !== true &&
    thread.lineage.sideChat !== true &&
    (deniedEnvironments.size === 0 || !deniedEnvironments.has(thread.environmentId))
  );
}

function sameSpaceMember(left: SpaceMember, right: SpaceMember): boolean {
  if (left === right) return true;
  const a = left.thread.source.latestThreadSend;
  const b = right.thread.source.latestThreadSend;
  return (
    left.key === right.key &&
    left.state === right.state &&
    left.status === right.status &&
    left.activity === right.activity &&
    left.thread.latestRun?.runId === right.thread.latestRun?.runId &&
    left.thread.latestRun?.status === right.thread.latestRun?.status &&
    left.thread.latestRun?.assistantMessageId === right.thread.latestRun?.assistantMessageId &&
    left.thread.source.pendingRuntimeRequest?.id ===
      right.thread.source.pendingRuntimeRequest?.id &&
    left.thread.pendingUserInputAt === right.thread.pendingUserInputAt &&
    left.thread.title === right.thread.title &&
    left.thread.pinnedAt === right.thread.pinnedAt &&
    left.thread.pinOrderKey === right.thread.pinOrderKey &&
    left.thread.activeOrderKey === right.thread.activeOrderKey &&
    left.thread.projectId === right.thread.projectId &&
    (a === b ||
      (a?.at === b?.at && a?.threadId === b?.threadId && a?.environmentId === b?.environmentId))
  );
}

function sameSpaceMembers(left: readonly SpaceMember[], right: readonly SpaceMember[]): boolean {
  if (left === right) return true;
  if (left.length !== right.length) return false;
  for (let i = 0; i < left.length; i++) {
    if (!sameSpaceMember(left[i]!, right[i]!)) return false;
  }
  return true;
}

function sameSpaceGroup(left: SpaceGroup, right: SpaceGroup): boolean {
  if (left === right) return true;
  return (
    left.key === right.key &&
    left.title === right.title &&
    left.projectTitle === right.projectTitle &&
    left.environmentLabel === right.environmentLabel &&
    left.timeLabel === right.timeLabel &&
    sameSpaceMember(left.lead, right.lead) &&
    sameSpaceMembers(left.members, right.members)
  );
}

/** Reuse unchanged rows without dropping order-only changes from Chats. */
export function reconcileSpaceGroups(
  previous: readonly SpaceGroup[],
  next: readonly SpaceGroup[],
): readonly SpaceGroup[] {
  if (previous === next) return previous;
  if (previous.length === 0 && next.length === 0) return previous;
  if (previous.length === next.length) {
    let exactMatch = true;
    for (let i = 0; i < next.length; i++) {
      if (!sameSpaceGroup(previous[i]!, next[i]!)) {
        exactMatch = false;
        break;
      }
    }
    if (exactMatch) return previous;
  }

  const prevByKey = new Map<string, SpaceGroup>();
  for (const group of previous) prevByKey.set(group.key, group);

  let reusedAny = false;
  const reconciled = new Array<SpaceGroup>(next.length);
  for (let i = 0; i < next.length; i++) {
    const candidate = next[i]!;
    const existing = prevByKey.get(candidate.key);
    if (existing !== undefined && sameSpaceGroup(existing, candidate)) {
      reconciled[i] = existing;
      reusedAny = true;
    } else {
      reconciled[i] = candidate;
    }
  }
  return reusedAny ? reconciled : next;
}

export function createSpaceTimeLabel(resolve: MessageResolver) {
  const labels = new WeakMap<EnvironmentThreadShell, { nowMs: number; text: string }>();
  return (thread: EnvironmentThreadShell, nowMs: number) => {
    const cached = labels.get(thread);
    if (cached?.nowMs === nowMs) return cached.text;
    const text = formatCompactRelativeTime(
      resolveThreadActivityTimestamp(thread) ?? thread.createdAt,
      resolve,
      nowMs,
    );
    labels.set(thread, { nowMs, text });
    return text;
  };
}

const TONE_BY_STATUS: Partial<Record<ThreadListStatus, SpaceTone>> = {
  approval: "approval",
  request: "approval",
  input: "input",
  action: "input",
  failed: "failed",
  limited: "failed",
  working: "working",
  preparing: "working",
  waiting: "working",
};

/** The agent a chat is listed for: one that needs the user, else the first with any news. */
export function spaceSpeaker({ lead, members }: SpaceGroup): SpaceMember {
  if (lead.state === "attention") return lead;
  return (
    members.find((member) => member.state === "attention") ??
    (lead.state === "idle" ? members.find((member) => member.state !== "idle") : undefined) ??
    lead
  );
}

const SECTIONS = ["attention", "done", "working", "idle"] as const;

/** Chats that need the user come first. Each section keeps the list's own order. */
export function sectionSpaceGroups(groups: readonly SpaceGroup[]): readonly SpaceGroup[] {
  return SECTIONS.flatMap((state) => groups.filter((group) => spaceSpeaker(group).state === state));
}

export function selectSpaceGroups(input: {
  readonly threads: readonly EnvironmentThreadShell[];
  readonly delegatedUnderParent: ReadonlySet<string>;
  readonly deniedEnvironments: ReadonlySet<EnvironmentId>;
  readonly environmentId: EnvironmentId | null;
  readonly scopedProjectKeys: ReadonlySet<string> | null;
  readonly projectTitles: ReadonlyMap<string, string>;
  readonly environmentLabels: ReadonlyMap<EnvironmentId, string>;
  readonly timeLabel: (thread: EnvironmentThreadShell, nowMs: number) => string;
  readonly now: string;
  readonly syncingEnvironments: ReadonlySet<EnvironmentId>;
  readonly activity: (
    status: ThreadListStatus,
    thread: EnvironmentThreadShell,
    unread: boolean,
  ) => string | undefined;
}): readonly SpaceGroup[] {
  const member = (thread: EnvironmentThreadShell, lead: boolean): SpaceMember => {
    const status = resolveThreadListRowStatus(thread);
    const unread =
      lead &&
      status === "ready" &&
      !input.syncingEnvironments.has(thread.environmentId) &&
      hasUnseenCompletion(thread);
    const activity = input.activity(status, thread, unread);
    const tone = TONE_BY_STATUS[status] ?? (unread ? "done" : "idle");
    return {
      key: scopedThreadKey(thread.environmentId, thread.id),
      thread,
      state: tone === "approval" || tone === "input" || tone === "failed" ? "attention" : tone,
      status,
      tone,
      ...(activity ? { activity } : {}),
    };
  };

  const { delegatedUnderParent, deniedEnvironments, environmentId, scopedProjectKeys } = input;

  // Index by the two original IDs so walking idle intermediates needs no string keys.
  const children = new Map<EnvironmentId, Map<ThreadId, EnvironmentThreadShell[]>>();
  const leadThreads: EnvironmentThreadShell[] = [];
  let hasHandoff = false;

  for (const thread of input.threads) {
    if (
      !isSpaceCandidate(thread, deniedEnvironments) ||
      (thread.snoozedUntil != null && effectiveSnoozed(thread, input))
    ) {
      continue;
    }

    const { relationshipToParent, parentThreadId } = thread.lineage;
    const isSubagent = relationshipToParent === "subagent";
    const parentEnvId =
      isSubagent && parentThreadId !== null
        ? thread.environmentId
        : thread.delegatedFrom?.environmentId;
    const parentId =
      isSubagent && parentThreadId !== null ? parentThreadId : thread.delegatedFrom?.threadId;
    if (parentEnvId !== undefined && parentId !== undefined) {
      let byParent = children.get(parentEnvId);
      if (!byParent) {
        byParent = new Map();
        children.set(parentEnvId, byParent);
      }
      const siblings = byParent.get(parentId);
      if (siblings) siblings.push(thread);
      else byParent.set(parentId, [thread]);
    }

    if (
      isSubagent ||
      (environmentId !== null && thread.environmentId !== environmentId) ||
      (scopedProjectKeys !== null &&
        !scopedProjectKeys.has(scopedProjectKey(thread.environmentId, thread.projectId))) ||
      isShownUnderParent(
        { environmentId: thread.environmentId, threadId: thread.id },
        thread.lineage,
        delegatedUnderParent,
      )
    ) {
      continue;
    }

    if (thread.handoff?.state === "departed") hasHandoff = true;
    leadThreads.push(thread);
  }

  // A continuation can hide a departed copy even if it is snoozed or settled.
  // Apply the shared list's visibility rules to the unfiltered shells in that case.
  let visibleLeadThreads = leadThreads;
  if (hasHandoff) {
    const listed = new Set(filterVisibleThreadListThreads(input.threads, input));
    visibleLeadThreads = leadThreads.filter((thread) => listed.has(thread));
  }

  const pinned: EnvironmentThreadShell[] = [];
  const active: EnvironmentThreadShell[] = [];
  for (const thread of visibleLeadThreads) {
    (thread.pinnedAt == null ? active : pinned).push(thread);
  }
  const leads = [
    ...sortPinnedThreadsByOrderKey(pinned),
    ...sortActiveThreadsByOrderKey(active, undefined, visibleLeadThreads),
  ];

  function collectMembers(lead: SpaceMember): readonly SpaceMember[] {
    const rootChildren = children.get(lead.thread.environmentId)?.get(lead.thread.id);
    if (!rootChildren) return EMPTY_MEMBERS;
    const members: SpaceMember[] = [];
    // An idle child can still connect a running grandchild to the listed thread.
    const queue = [lead.thread];
    for (const parent of queue) {
      const byParent = children.get(parent.environmentId);
      if (!byParent) continue;
      const descendants = byParent.get(parent.id);
      if (!descendants) continue;
      byParent.delete(parent.id);
      for (const child of descendants) {
        queue.push(child);
        if (
          threadFollowsConnection(child) ||
          child.remoteWorking ||
          resolveThreadRequest(child) !== null
        ) {
          members.push(member(child, false));
        }
      }
    }
    if (members.length > 1) members.sort(byCreation);
    return members.length === 0 ? EMPTY_MEMBERS : members;
  }

  const nowMs = Date.parse(input.now);
  return leads.map((thread) => {
    const lead = member(thread, true);
    return {
      key: lead.key,
      title: thread.title,
      projectTitle:
        input.projectTitles.get(scopedProjectKey(thread.environmentId, thread.projectId)) ?? "",
      environmentLabel: input.environmentLabels.get(thread.environmentId) ?? "",
      timeLabel: input.timeLabel(thread, nowMs),
      lead,
      members: collectMembers(lead),
    };
  });
}
