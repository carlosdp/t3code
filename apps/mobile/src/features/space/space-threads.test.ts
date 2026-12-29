import { threadKey } from "@t3tools/client-runtime/state/entities";
import { presentThreadShell } from "@t3tools/client-runtime/state/models";
import type { PendingThreadRequests } from "@t3tools/client-runtime/state/thread-requests";
import { EnvironmentId, RunId, RuntimeRequestId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as DateTime from "effect/DateTime";
import { mSource } from "gt-react-native";
import { expect, it } from "vite-plus/test";

import { makeRawThreadShell, makeThreadShellFixture } from "../../test-fixtures";
import { deskLine, deskRequest, deskVisitors } from "./front-desk";
import { createSpaceTimeLabel, reconcileSpaceGroups, selectSpaceGroups } from "./space-threads";

const local = EnvironmentId.make("local");
const remote = EnvironmentId.make("remote");
const root = makeThreadShellFixture({ environmentId: local, id: ThreadId.make("root") });
const options = {
  deniedEnvironments: new Set<EnvironmentId>(),
  syncingEnvironments: new Set<EnvironmentId>(),
  delegatedUnderParent: new Set<string>(),
  environmentId: null,
  scopedProjectKeys: null,
  projectTitles: new Map([
    [`${local}:${root.projectId}`, "Local checkout"],
    [`${remote}:${root.projectId}`, "Remote checkout"],
  ]),
  environmentLabels: new Map([
    [local, "Work Mac"],
    [remote, "Linux box"],
  ]),
  timeLabel: createSpaceTimeLabel(mSource),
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
      projectTitle: "Local checkout",
      environmentLabel: "Work Mac",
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

it("updates pinned chat order and the menu even when no agent changes state", () => {
  const other = { ...root, id: ThreadId.make("other"), pinnedAt: options.now, pinOrderKey: "m" };
  const list = (pinOrderKey: string | null) =>
    selectSpaceGroups({
      ...options,
      threads: [other, { ...root, pinnedAt: pinOrderKey ? options.now : null, pinOrderKey }],
    });
  const initial = list("a");
  const moved = reconcileSpaceGroups(initial, list("z"));
  expect(initial.map((room) => room.key)).toEqual(["local:root", "local:other"]);
  expect(moved.map((room) => room.key)).toEqual(["local:other", "local:root"]);
  expect(moved[0]).toBe(initial[1]);
  expect(reconcileSpaceGroups(moved, list(null))[1]?.lead.thread.pinnedAt).toBeNull();
});

it("lines up only requests this device can answer, longest wait first", () => {
  const waiting = (environmentId: EnvironmentId, id: string, second: number) =>
    presentThreadShell(
      environmentId,
      makeRawThreadShell({
        id: ThreadId.make(id),
        pendingRuntimeRequest: {
          id: RuntimeRequestId.make(`ask-${id}`),
          kind: "command",
          createdAt: DateTime.makeUnsafe(second * 1000),
        },
      }),
    );
  const threads = [
    waiting(local, "newer", 2),
    waiting(local, "older", 1),
    waiting(remote, "away", 0),
    root,
  ];
  const visitors = deskVisitors(selectSpaceGroups({ ...options, threads }));
  const line = (...rest: [answered?: string, later?: string]) =>
    deskLine(
      visitors,
      new Set([local]),
      (id) => id === rest[0],
      rest[1] ? [RuntimeRequestId.make(rest[1])] : [],
    ).map(({ thread }) => thread.id);
  expect(line()).toEqual(["older", "newer"]);
  expect(line("ask-older")).toEqual(["newer"]);
  expect(line(undefined, "ask-older")).toEqual(["newer", "older"]);
});

it("takes a request as settled only once an up-to-date conversation no longer has it", () => {
  const ask = RuntimeRequestId.make("ask");
  const other = RuntimeRequestId.make("other");
  const pending = (...ids: RuntimeRequestId[]): PendingThreadRequests => ({
    approvals: ids.map((requestId) => ({
      requestId,
      requestKind: "command",
      createdAt: options.now,
      responseCapability: "live",
    })),
    userInputs: [],
  });
  const state: Parameters<typeof deskRequest>[0] = {
    requestId: ask,
    userOnly: false,
    shown: true,
    closed: false,
    listedRequestId: ask,
    pending: pending(ask, other),
    live: true,
    answered: () => false,
  };
  const cases: readonly [Partial<typeof state>, string][] = [
    [{}, ask],
    // The list can already name another request, and a cached conversation can lag behind.
    [{ listedRequestId: other }, ask],
    [{ pending: pending(), live: false }, ask],
    [{ pending: null }, ask],
    [{ pending: pending(other) }, "resolved"],
    [{ closed: true }, "closed"],
    [{ shown: false, pending: null }, "loading"],
    [{ shown: false, pending: pending(other) }, other],
    [{ userOnly: true, pending: pending() }, ask],
  ];
  for (const [change, expected] of cases)
    expect(deskRequest({ ...state, ...change }), JSON.stringify(change)).toBe(expected);
});
