import type {
  EnvironmentId,
  ProjectId,
  PullRequestAction,
  PullRequestListCursors,
  PullRequestListEntry,
  PullRequestListProjectError,
  PullRequestListResult,
  PullRequestSummary,
  ThreadPullRequestSnapshot,
} from "@t3tools/contracts";

import { toSortableTimestamp } from "@t3tools/client-runtime/state/thread-sort";
import { foldPullRequestCompletionSearch } from "@t3tools/shared/pullRequestComposerTrigger";

export interface EnvironmentPullRequestEntry extends PullRequestListEntry {
  readonly environmentId: EnvironmentId;
}

export interface EnvironmentPullRequestError extends PullRequestListProjectError {
  readonly environmentId: EnvironmentId;
}

export type PullRequestViewers = PullRequestListResult["viewers"];

type ScopedEntry = PullRequestListEntry & { readonly environmentId?: string };

export function pullRequestLabelColor(color: string | null): string | null {
  const hex = color?.trim().replace(/^#/, "") ?? "";
  return /^[0-9a-fA-F]{6}$/.test(hex) ? `#${hex}` : null;
}

export function matchesPullRequestQuery(entry: PullRequestListEntry, query: string): boolean {
  const normalizedQuery = foldPullRequestCompletionSearch(query.trim());
  if (normalizedQuery.length === 0) return true;
  const haystack = foldPullRequestCompletionSearch(
    `#${entry.number} ${entry.title} ${entry.repository} ${entry.headBranch} ${entry.author?.login ?? ""}`,
  );
  return normalizedQuery.split(/\s+/u).every((term) => haystack.includes(term));
}

export function pullRequestEntryKey(entry: ScopedEntry): string {
  const scope = entry.environmentId === undefined ? "" : `${entry.environmentId}:`;
  return `${scope}${entry.host}:${entry.repository}#${entry.number}`;
}

const pullRequestProjectRefKey = (environmentId: EnvironmentId, projectId: ProjectId) =>
  JSON.stringify([environmentId, projectId]);

export interface MergedPullRequestList {
  readonly viewers: PullRequestViewers;
  readonly providers: PullRequestListResult["providers"];
  readonly refinedProjectKeys: ReadonlySet<string>;
  readonly entries: ReadonlyArray<EnvironmentPullRequestEntry>;
  readonly errors: ReadonlyArray<EnvironmentPullRequestError>;
  readonly truncated: boolean;
  readonly nextCursors: Readonly<Record<string, PullRequestListCursors>>;
  readonly truncatedEnvironments: ReadonlyArray<string>;
}

export function mergePullRequestLists(
  answers: ReadonlyArray<readonly [EnvironmentId, PullRequestListResult]>,
): MergedPullRequestList | null {
  if (answers.length === 0) return null;
  const viewers: Record<string, string> = {};
  const truncatedEnvironments = new Set<string>();
  const providers = new Map<string, PullRequestListResult["providers"][number]>();
  const refinedProjectKeys = new Set<string>();
  const entries = new Map<string, EnvironmentPullRequestEntry>();
  const errors: EnvironmentPullRequestError[] = [];
  const nextCursors: Record<string, PullRequestListCursors> = {};
  let truncated = false;
  for (const [environmentId, answer] of answers) {
    for (const [host, login] of Object.entries(answer.viewers)) {
      viewers[`${environmentId} ${host}`] = login;
    }
    for (const provider of answer.providers) {
      for (const id of provider.projectIds ?? [])
        refinedProjectKeys.add(pullRequestProjectRefKey(environmentId, id));
      const held = providers.get(provider.host);
      providers.set(
        provider.host,
        held === undefined
          ? provider
          : {
              ...(held.configured ? held : provider),
              projectCount: held.projectCount + provider.projectCount,
              searchesOnHost: held.searchesOnHost && provider.searchesOnHost,
              configured: held.configured || provider.configured,
            },
      );
    }
    for (const entry of answer.entries) {
      const held = entries.get(entry.url);
      if (
        held === undefined ||
        (held.environmentId === environmentId && entry.updatedAt > held.updatedAt)
      ) {
        entries.set(entry.url, { ...entry, environmentId });
      }
    }
    errors.push(...answer.errors.map((error) => ({ ...error, environmentId })));
    truncated ||= answer.truncated;
    if (answer.truncated) truncatedEnvironments.add(environmentId);
    if (Object.keys(answer.nextCursors).length > 0) {
      nextCursors[environmentId] = { ...nextCursors[environmentId], ...answer.nextCursors };
    }
  }
  return {
    viewers,
    providers: [...providers.values()],
    refinedProjectKeys,
    entries: [...entries.values()].toSorted(comparePullRequestsByRecency),
    errors,
    truncated,
    nextCursors,
    truncatedEnvironments: [...truncatedEnvironments],
  };
}

function scorePullRequestMatch(entry: PullRequestListEntry, query: string): number {
  const needle = foldPullRequestCompletionSearch(query.trim());
  if (needle.length === 0) return 0;
  const number = needle.replace(/^#/u, "");
  if (String(entry.number) === number) return 100;

  const title = foldPullRequestCompletionSearch(entry.title);
  const terms = needle.split(/\s+/u).filter((term) => term.length > 0);
  if (title === needle) return 90;
  if (title.includes(needle)) return 80;
  if (terms.length > 1 && terms.every((term) => title.includes(term))) return 70;
  if (foldPullRequestCompletionSearch(entry.headBranch).includes(needle)) return 60;
  if (foldPullRequestCompletionSearch(entry.author?.login ?? "").includes(needle)) return 50;
  if (foldPullRequestCompletionSearch(entry.repository).includes(needle)) return 40;
  if (terms.some((term) => title.includes(term))) return 30;
  return 10;
}

export function rankPullRequestMatches<Entry extends PullRequestListEntry>(
  entries: ReadonlyArray<Entry>,
  query: string,
): ReadonlyArray<Entry> {
  if (query.trim().length === 0) return entries;
  return entries.toSorted((left, right) => {
    const byScore = scorePullRequestMatch(right, query) - scorePullRequestMatch(left, query);
    return byScore !== 0 ? byScore : comparePullRequestsByRecency(left, right);
  });
}

function comparePullRequestsByRecency(left: PullRequestListEntry, right: PullRequestListEntry) {
  const leftUpdated = toSortableTimestamp(left.updatedAt);
  const rightUpdated = toSortableTimestamp(right.updatedAt);
  const measured = Number(leftUpdated === null) - Number(rightUpdated === null);
  if (measured !== 0) return measured;
  if (leftUpdated === null || rightUpdated === null) return 0;
  return rightUpdated - leftUpdated;
}

export type PullRequestQuickAction = "close" | "merge" | "ready" | "reopen";

export function pullRequestQuickActions(
  entry: Pick<EnvironmentPullRequestEntry, "state" | "isDraft">,
  hostActions: ReadonlySet<PullRequestAction>,
): ReadonlyArray<PullRequestQuickAction> {
  const forState: ReadonlyArray<PullRequestQuickAction> =
    entry.state === "merged"
      ? []
      : entry.state === "closed"
        ? ["reopen"]
        : entry.isDraft
          ? ["close", "ready"]
          : ["close", "merge"];
  return forState.filter((action) => hostActions.has(action));
}

export const UNDATED_PULL_REQUEST_UPDATED_AT = "1970-01-01T00:00:00.000Z";

// The live summary wins; null in it is an explicit clear, absent falls back to the saved snapshot.
export function linkedPullRequestRowDetails(
  summary: PullRequestSummary | null,
  snapshot: ThreadPullRequestSnapshot | null,
) {
  return {
    checksState: summary?.checksState !== undefined ? summary.checksState : snapshot?.checksState,
    reviewDecision:
      summary?.reviewDecision !== undefined ? summary.reviewDecision : snapshot?.reviewDecision,
    author: summary?.author !== undefined ? summary.author : snapshot?.author,
    additions: summary?.additions ?? snapshot?.additions ?? 0,
    deletions: summary?.deletions ?? snapshot?.deletions ?? 0,
    // Undated saved links are seeded with the epoch; keep them undated.
    updatedAt:
      summary !== null && summary.updatedAt !== UNDATED_PULL_REQUEST_UPDATED_AT
        ? summary.updatedAt
        : snapshot?.updatedAt,
  };
}
