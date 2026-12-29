import {
  mergePullRequestLists,
  type EnvironmentPullRequestEntry,
} from "@t3tools/client-runtime/pull-request-list-merge";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { PullRequestAction, PullRequestListEntry } from "@t3tools/contracts/pullRequest";
import { SourceControlProviderKind } from "@t3tools/contracts/sourceControl";
import { matchesPullRequestQuery } from "@t3tools/shared/pullRequestComposerTrigger";
import { describe, expect, it } from "vite-plus/test";

import {
  pullRequestEntryKey,
  pullRequestLabelColor,
  pullRequestQuickActions,
  rankPullRequestMatches,
} from "./pullRequestList.logic";

function entry(
  overrides: Partial<EnvironmentPullRequestEntry> & Pick<PullRequestListEntry, "number">,
) {
  return {
    environmentId: "env-1",
    provider: SourceControlProviderKind.make("github"),
    host: "github.com",
    projectId: "project-1",
    projectTitle: "wade",
    repository: "pingdotgg/t3code",
    title: "Improve command view",
    url: `https://github.com/pingdotgg/t3code/pull/${overrides.number}`,
    author: { login: "octocat", name: null, avatarUrl: null },
    headBranch: `feat/branch-${overrides.number}`,
    baseBranch: "main",
    state: "open",
    isDraft: false,
    mergeability: "mergeable",
    additions: 1,
    deletions: 0,
    createdAt: "2026-07-01T00:00:00Z",
    updatedAt: "2026-07-02T00:00:00Z",
    viewerReviewRequested: false,
    labels: [],
    ...overrides,
  } as EnvironmentPullRequestEntry;
}

describe("pullRequestList.logic", () => {
  it("normalizes label hex colors", () => {
    expect(pullRequestLabelColor("ff00aa")).toBe("#ff00aa");
    expect(pullRequestLabelColor("#123456")).toBe("#123456");
    expect(pullRequestLabelColor("invalid")).toBeNull();
    expect(pullRequestLabelColor(null)).toBeNull();
  });

  it("matches and ranks composer pull request searches", () => {
    const pr1 = entry({ number: 101, title: "Fix cache invalidation" });
    const pr2 = entry({ number: 202, title: "Add command dashboard" });
    expect(matchesPullRequestQuery(pr1, "#101")).toBe(true);
    expect(matchesPullRequestQuery(pr1, "command")).toBe(false);
    expect(rankPullRequestMatches([pr1, pr2], "202").map((item) => item.number)).toEqual([
      202, 101,
    ]);
  });

  it("builds unique scoped entry keys and merges environment lists", () => {
    const env1 = "env-1" as EnvironmentId;
    const env2 = "env-2" as EnvironmentId;
    const a = entry({ environmentId: env1, number: 1, updatedAt: "2026-07-01T00:00:00Z" });
    const b = entry({ environmentId: env2, number: 2, updatedAt: "2026-07-03T00:00:00Z" });
    expect(pullRequestEntryKey(a)).toBe("env-1:github.com:pingdotgg/t3code#1");
    const merged = mergePullRequestLists([
      [
        env1,
        { viewers: {}, providers: [], entries: [a], errors: [], truncated: false, nextCursors: {} },
      ],
      [
        env2,
        { viewers: {}, providers: [], entries: [b], errors: [], truncated: false, nextCursors: {} },
      ],
    ]);
    expect(merged?.entries.map((item) => item.number)).toEqual([2, 1]);
  });

  it("computes quick actions by pull request state and host support", () => {
    const all = new Set<PullRequestAction>(["close", "merge", "ready", "reopen"]);
    expect(
      pullRequestQuickActions(entry({ number: 1, state: "open", isDraft: false }), all),
    ).toEqual(["close", "merge"]);
    expect(
      pullRequestQuickActions(entry({ number: 1, state: "open", isDraft: true }), all),
    ).toEqual(["close", "ready"]);
    expect(pullRequestQuickActions(entry({ number: 1, state: "closed" }), all)).toEqual(["reopen"]);
    expect(pullRequestQuickActions(entry({ number: 1, state: "merged" }), all)).toEqual([]);
  });
});
