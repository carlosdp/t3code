import {
  threadFollowsConnection,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import { filterVisibleThreadListThreads } from "@t3tools/client-runtime/state/thread-list";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import {
  resolveThreadListRowStatus,
  resolveThreadRequest,
  type ThreadListStatus,
} from "@t3tools/client-runtime/state/thread-status";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";

import { scopedThreadKey } from "../../lib/scopedEntities";

export interface SpaceMember {
  readonly key: string;
  readonly thread: EnvironmentThreadShell;
  readonly state: "idle" | "working" | "attention";
  readonly activity?: string;
}

export interface SpaceGroup {
  readonly key: string;
  readonly title: string;
  readonly lead: SpaceMember;
  readonly members: readonly SpaceMember[];
}

const rank = { attention: 0, working: 1, idle: 2 };

function byCreation(left: SpaceMember, right: SpaceMember) {
  return (
    left.thread.createdAt.localeCompare(right.thread.createdAt) || left.key.localeCompare(right.key)
  );
}

export function selectSpaceGroups(input: {
  readonly threads: readonly EnvironmentThreadShell[];
  readonly delegatedUnderParent: ReadonlySet<string>;
  readonly deniedEnvironments: ReadonlySet<EnvironmentId>;
  readonly environmentId: EnvironmentId | null;
  readonly scopedProjectKeys: ReadonlySet<string> | null;
  readonly now: string;
  readonly activity: (
    status: ThreadListStatus,
    thread: EnvironmentThreadShell,
  ) => string | undefined;
}): readonly SpaceGroup[] {
  const active = (thread: EnvironmentThreadShell) =>
    !input.deniedEnvironments.has(thread.environmentId) &&
    thread.deletedAt === null &&
    thread.archivedAt === null &&
    thread.workflowRun == null &&
    thread.lineage.workflowStep !== true &&
    thread.lineage.commandMonitor !== true &&
    thread.lineage.sideChat !== true &&
    thread.settledOverride !== "settled" &&
    !effectiveSnoozed(thread, input);
  const member = (thread: EnvironmentThreadShell): SpaceMember => {
    const status = resolveThreadListRowStatus(thread);
    const activity = input.activity(status, thread);
    const working = status === "working" || status === "preparing" || status === "waiting";
    const attention =
      status === "input" ||
      status === "approval" ||
      status === "action" ||
      status === "request" ||
      status === "failed" ||
      status === "limited";
    return {
      key: scopedThreadKey(thread.environmentId, thread.id),
      thread,
      state: attention ? "attention" : working ? "working" : "idle",
      ...(activity ? { activity } : {}),
    };
  };

  // Index by the two original IDs so walking idle intermediates needs no string keys.
  const children = new Map<EnvironmentId, Map<ThreadId, EnvironmentThreadShell[]>>();
  for (const thread of input.threads) {
    const { relationshipToParent, parentThreadId } = thread.lineage;
    const parent =
      relationshipToParent === "subagent" && parentThreadId !== null
        ? { environmentId: thread.environmentId, threadId: parentThreadId }
        : thread.delegatedFrom;
    if (!parent || !active(thread)) continue;
    const { environmentId, threadId: parentId } = parent;
    let byParent = children.get(environmentId);
    if (!byParent) {
      byParent = new Map();
      children.set(environmentId, byParent);
    }
    const siblings = byParent.get(parentId);
    if (siblings) siblings.push(thread);
    else byParent.set(parentId, [thread]);
  }

  const leads = filterVisibleThreadListThreads(input.threads, input)
    .filter(active)
    .map(member)
    .sort((left, right) => {
      return (
        rank[left.state] - rank[right.state] ||
        right.thread.updatedAt.localeCompare(left.thread.updatedAt) ||
        byCreation(left, right)
      );
    });
  return leads.map((lead) => {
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
          members.push(member(child));
        }
      }
    }
    return { key: lead.key, title: lead.thread.title, lead, members: members.sort(byCreation) };
  });
}
