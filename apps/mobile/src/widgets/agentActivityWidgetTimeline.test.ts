import { describe, expect, it } from "vite-plus/test";

import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { RelayAgentActivityAggregateState } from "@t3tools/contracts/relay";

import {
  AGENT_ACTIVITY_WIDGET_STALE_AFTER_MS,
  agentActivityWidgetTimeline,
  agentLiveActivityProps,
} from "./agentActivityWidgetTimeline";

const now = Date.parse("2026-10-18T10:00:00.000Z");

type Row = RelayAgentActivityAggregateState["activities"][number];

function row(phase: Row["phase"], status: string): Row {
  return {
    environmentId: "env-1" as EnvironmentId,
    threadId: `thread-${phase}` as ThreadId,
    projectTitle: "t3code",
    threadTitle: `Thread ${phase}`,
    modelTitle: "GPT-5.5",
    phase,
    status,
    updatedAt: "2026-10-18T09:59:00.000Z",
    deepLink: `/threads/env-1/thread-${phase}`,
  };
}

function aggregate(activities: ReadonlyArray<Row>): RelayAgentActivityAggregateState {
  return {
    title: "Wade",
    subtitle: "Agent work in progress",
    activeCount: activities.length,
    updatedAt: "2026-10-18T09:59:00.000Z",
    activities,
  };
}

describe("agentActivityWidgetTimeline", () => {
  it("marks unfinished rows out of date once the widget can no longer vouch for them", () => {
    const timeline = agentActivityWidgetTimeline(
      {
        kind: "snapshot",
        aggregate: aggregate([row("running", "Working"), row("completed", "Done")]),
      },
      now,
    );

    expect(timeline.map((entry) => entry.date.getTime())).toEqual([
      now,
      now + AGENT_ACTIVITY_WIDGET_STALE_AFTER_MS,
    ]);
    expect(timeline[0]?.props.activities.map((entry) => entry.phase)).toEqual([
      "running",
      "completed",
    ]);
    expect(timeline[1]?.props.activities.map((entry) => [entry.phase, entry.status])).toEqual([
      ["stale", "Out of date"],
      ["completed", "Done"],
    ]);
  });
  it("fits ten portraits and their translated totals in the Live Activity envelope", () => {
    const activities = Array.from({ length: 10 }, (_, index) => ({
      ...row(index === 0 ? "waiting_for_input" : "running", "Working"),
      threadId: `thread-${index}` as ThreadId,
      threadTitle: "🧑🏿‍🔬リリース".repeat(55),
    }));
    const [entry] = agentActivityWidgetTimeline(
      { kind: "snapshot", aggregate: { ...aggregate(activities), activeCount: 1100 } },
      now,
    );
    const fitted = agentLiveActivityProps(entry!.props, "wade-dev");
    expect(fitted.activities.map((item) => item.leadAvatar)).toEqual(
      entry!.props.activities.map((item) => item.leadAvatar),
    );
    expect(fitted.activities).toHaveLength(10);
    expect(fitted.activities[9]!.deepLink).toEqual(activities[9]!.deepLink);
    expect(fitted.text?.active["1100"]).toBe("1100 active");
    expect(fitted.text?.needYou["1"]).toBe("1 needs you");
    expect(fitted.urlScheme).toBe("wade-dev");
    expect(
      new TextEncoder().encode(
        JSON.stringify({ name: "AgentActivity", props: JSON.stringify(fitted) }),
      ).length,
    ).toBeLessThanOrEqual(4096);
  });

  it("renders a generic connect prompt when no environments are configured and passes urlScheme", () => {
    const timeline = agentActivityWidgetTimeline(
      { kind: "no-environments" },
      now,
      undefined,
      "wade",
    );

    expect(timeline).toHaveLength(1);
    expect(timeline[0]?.props.subtitle).toBe("Connect an environment to see agents");
    expect(timeline[0]?.props.urlScheme).toBe("wade");
  });
});
