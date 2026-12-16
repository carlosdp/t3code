import { threadKey } from "@t3tools/client-runtime/state/entities";
import { presentThreadShell } from "@t3tools/client-runtime/state/models";
import { EnvironmentId, RunId, ThreadId } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

import { makeRawThreadShell, makeThreadShellFixture } from "../../test-fixtures";
import { selectSpaceGroups } from "./space-threads";

const local = EnvironmentId.make("local");
const remote = EnvironmentId.make("remote");
const root = makeThreadShellFixture({ environmentId: local, id: ThreadId.make("root") });
const options = {
  deniedEnvironments: new Set<EnvironmentId>(),
  syncingEnvironments: new Set<EnvironmentId>(),
  delegatedUnderParent: new Set<string>(),
  environmentId: null,
  scopedProjectKeys: null,
  now: "2026-01-01T00:00:00.000Z",
  activity: () => undefined,
};

it("keeps live descendants with their delegating chat only while their host is readable", () => {
  const delegate = makeThreadShellFixture({
    id: ThreadId.make("worker"),
    environmentId: remote,
    delegatedFrom: { environmentId: local, threadId: root.id, title: root.title },
  });
  const child = presentThreadShell(
    remote,
    makeRawThreadShell({
      id: ThreadId.make("child"),
      lineage: {
        rootThreadId: delegate.id,
        parentThreadId: delegate.id,
        relationshipToParent: "subagent",
      },
      activityRunStatus: "running",
    }),
  );
  const input = {
    ...options,
    threads: [child, delegate, { ...root, id: delegate.id }, root],
    delegatedUnderParent: new Set([threadKey({ environmentId: remote, threadId: delegate.id })]),
  };
  expect(selectSpaceGroups(input)).toMatchObject([
    {
      key: "local:root",
      lead: { state: "idle" },
      members: [{ key: "remote:child", state: "working" }],
    },
    { key: "local:worker", members: [] },
  ]);
  expect(selectSpaceGroups({ ...input, deniedEnvironments: new Set([remote]) })).toMatchObject([
    { key: "local:root", members: [] },
    { key: "local:worker", members: [] },
  ]);
  expect(selectSpaceGroups({ ...input, deniedEnvironments: new Set([local]) })).toEqual([]);
});

it("resurfaces a snoozed chat at its deadline or immediately for an approval", () => {
  const snoozedUntil = "2026-01-01T00:00:30.000Z";
  const thread = { ...root, snoozedUntil };
  const input = { ...options, threads: [thread] };
  expect(selectSpaceGroups(input)).toEqual([]);
  expect(selectSpaceGroups({ ...input, now: snoozedUntil })).toMatchObject([
    { lead: { state: "idle" } },
  ]);
  expect(
    selectSpaceGroups({ ...input, threads: [{ ...thread, hasPendingApprovals: true }] }),
  ).toMatchObject([{ lead: { state: "attention" } }]);
});

it("shows Done only for an unread, confirmed completion and clears it after visiting", () => {
  const completedAt = "2026-01-01T00:04:00.000Z";
  const thread = makeThreadShellFixture({
    environmentId: local,
    lastVisitedAt: options.now,
    latestRun: {
      runId: RunId.make("run"),
      status: "completed",
      requestedAt: options.now,
      startedAt: options.now,
      completedAt,
      assistantMessageId: null,
    },
  });
  const input = { ...options, threads: [thread] };
  expect(selectSpaceGroups(input)[0]?.lead.state).toBe("done");
  expect(
    selectSpaceGroups({ ...input, syncingEnvironments: new Set([local]) })[0]?.lead.state,
  ).toBe("idle");
  expect(
    selectSpaceGroups({ ...input, threads: [{ ...thread, lastVisitedAt: completedAt }] })[0]?.lead
      .state,
  ).toBe("idle");
  expect(
    selectSpaceGroups({ ...input, threads: [{ ...thread, hasPendingApprovals: true }] })[0]?.lead
      .state,
  ).toBe("attention");
});
