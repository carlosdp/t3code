import type {
  PullRequestAction,
  PullRequestListEntry,
  PullRequestSummary,
  ThreadPullRequestSnapshot,
} from "@t3tools/contracts";

import {
  comparePullRequestsByRecency,
  type EnvironmentPullRequestEntry,
} from "@t3tools/client-runtime/pull-request-list-merge";
import { foldPullRequestCompletionSearch } from "@t3tools/shared/pullRequestComposerTrigger";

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
  return entries
    .map((entry) => ({ entry, score: scorePullRequestMatch(entry, query) }))
    .sort((a, b) => b.score - a.score || comparePullRequestsByRecency(a.entry, b.entry))
    .map(({ entry }) => entry);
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
