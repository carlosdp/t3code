import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { RepositoryIdentity } from "@t3tools/contracts/environment";
import type {
  PullRequestListCursors,
  PullRequestListEntry,
  PullRequestListProjectError,
  PullRequestListResult,
} from "@t3tools/contracts/pullRequest";

import { toSortableTimestamp } from "./state/threadSort.ts";

export interface EnvironmentPullRequestEntry extends PullRequestListEntry {
  readonly environmentId: EnvironmentId;
}

export interface EnvironmentPullRequestError extends PullRequestListProjectError {
  readonly environmentId: EnvironmentId;
}

const pullRequestProjectRefKey = (environmentId: EnvironmentId, projectId: ProjectId) =>
  JSON.stringify([environmentId, projectId]);

/** Newest update first; a row without a readable time goes last. */
export function compareUpdateTimestamps(left: number | null, right: number | null) {
  if (left === null || right === null) return Number(left === null) - Number(right === null);
  return right - left;
}

export interface MergedPullRequestList {
  /** Each environment's viewer per host, keyed `${environmentId} ${host}`. */
  readonly viewers: Readonly<Record<string, string>>;
  readonly providers: PullRequestListResult["providers"];
  /** `[environmentId, projectId]` keys of the projects a host answered for. */
  readonly refinedProjectKeys: ReadonlySet<string>;
  readonly entries: ReadonlyArray<EnvironmentPullRequestEntry>;
  readonly errors: ReadonlyArray<EnvironmentPullRequestError>;
  readonly truncated: boolean;
  readonly nextCursors: Readonly<Record<string, PullRequestListCursors>>;
  readonly truncatedEnvironments: ReadonlyArray<string>;
}

/**
 * The first environment to answer keeps a pull request several
 * read (a newer copy from that same environment replaces it), a host's providers add up, and the
 * rows are sorted newest first.
 */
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
  const merged =
    entries.size < 2
      ? Array.from(entries.values())
      : Array.from(entries.values(), (entry) => ({
          entry,
          updatedAtMs: toSortableTimestamp(entry.updatedAt) ?? Number.NEGATIVE_INFINITY,
        }))
          // Equal times compare as 0 explicitly: -Infinity minus -Infinity is NaN.
          .sort((left, right) =>
            right.updatedAtMs === left.updatedAtMs ? 0 : right.updatedAtMs - left.updatedAtMs,
          )
          .map(({ entry }) => entry);
  return {
    viewers,
    providers: [...providers.values()],
    refinedProjectKeys,
    entries: merged,
    errors,
    truncated,
    nextCursors,
    truncatedEnvironments: [...truncatedEnvironments],
  };
}

export interface AssignableProject {
  readonly id: ProjectId;
  readonly environmentId: EnvironmentId;
  readonly repositoryIdentity?:
    | Partial<Pick<RepositoryIdentity, "canonicalKey" | "provider" | "locator">>
    | null
    | undefined;
}

export const pullRequestRepositoryKey = (project: AssignableProject): string | undefined =>
  project.repositoryIdentity?.canonicalKey?.toLowerCase();
