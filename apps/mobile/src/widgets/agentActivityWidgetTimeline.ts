import { leadAvatar } from "@t3tools/shared/leadAvatar";
import {
  AGENT_ACTIVITY_MAX_ROWS,
  liveActivityRows,
  type AgentActivityAggregateState,
} from "@t3tools/shared/agentAwareness";
import { mSource, msg, plural, part } from "gt-react-native";

import type { MessageResolver } from "../i18n/messages";

import type { AgentActivityProps, AgentActivityText } from "./AgentActivity";

// The widget only refreshes while the app is open or on a background refresh, so after this long
// it stops claiming an agent is still working. Matches the Live Activity's stale date.
export const AGENT_ACTIVITY_WIDGET_STALE_AFTER_MS = 10 * 60_000;

export type AgentActivityWidgetSource =
  | { readonly kind: "signed-out" }
  | { readonly kind: "no-environments" }
  | { readonly kind: "unavailable" }
  | { readonly kind: "loading" }
  | { readonly kind: "snapshot"; readonly aggregate: AgentActivityAggregateState | null };

function countTable(maxCount: number, format: (count: number) => string) {
  const counts = Array.from(
    { length: Math.min(AGENT_ACTIVITY_MAX_ROWS, maxCount) },
    (_, index) => index + 1,
  );
  if (maxCount > AGENT_ACTIVITY_MAX_ROWS) counts.push(maxCount);
  return Object.fromEntries(counts.map((count) => [String(count), format(count)]));
}

/** Localize the visible counts and the total, even when the roster overflows. */
export function agentActivityText(
  maxCount: number,
  resolve: MessageResolver = mSource,
): AgentActivityText {
  return {
    labRoster: resolve(msg("Lab roster")),
    handsUp: resolve(msg("Hands up")),
    allClear: resolve(msg("All clear")),
    working: resolve(msg("Working")),
    connecting: resolve(msg("Connecting")),
    outOfDate: resolve(msg("Out of date")),
    failed: resolve(msg({ context: "agent work status" })`Failed`),
    done: resolve(msg({ context: "agent work status" })`Done`),
    workFailed: resolve(msg("Agent work failed")),
    workCompleted: resolve(msg("Agent work completed")),
    statusOutOfDate: resolve(msg("Agent status out of date")),
    approval: resolve(msg({ context: "agent waits for an approval" })`Approval`),
    input: resolve(msg({ context: "agent waits for user input" })`Input`),
    noActiveAgents: resolve(msg("No active agents")),
    activeAgents: countTable(maxCount, (count) =>
      resolve(
        msg`${plural(
          { count },
          {
            one: part`${{ count }} active agent`,
            other: part`${{ count }} active agents`,
          },
        )}`,
      ),
    ),
    active: countTable(maxCount, (count) =>
      resolve(
        msg({ context: "number of agents working" })`${plural(
          { count },
          {
            one: part`${{ count }} active`,
            other: part`${{ count }} active`,
          },
        )}`,
      ),
    ),
    needAttention: countTable(maxCount, (count) =>
      resolve(
        msg`${plural(
          { count },
          {
            one: part`${{ count }} needs attention`,
            other: part`${{ count }} need attention`,
          },
        )}`,
      ),
    ),
    needYou: countTable(maxCount, (count) =>
      resolve(
        msg`${plural(
          { count },
          {
            one: part`${{ count }} needs you`,
            other: part`${{ count }} need you`,
          },
        )}`,
      ),
    ),
  };
}

export function agentLiveActivityProps(
  props: AgentActivityProps,
  urlScheme: string,
): AgentActivityProps {
  const attention = props.activities.filter(
    (row) => row.phase === "waiting_for_input" || row.phase === "waiting_for_approval",
  ).length;
  const copy = props.text;
  const label = (table: Readonly<Record<string, string>>, count: number) => {
    const value = table[count];
    return value ? { [count]: value } : {};
  };
  const text = copy && {
    ...copy,
    active: label(copy.active, props.activeCount),
    activeAgents: label(copy.activeAgents, props.activeCount),
    needYou: label(copy.needYou, attention),
    needAttention: label(copy.needAttention, attention),
  };
  const encoder = new TextEncoder();
  for (const length of [72, 36, 18, 8]) {
    const fitted = {
      ...props,
      ...(text ? { text } : {}),
      urlScheme,
      activities: liveActivityRows(props.activities, length, length === 8),
    };
    const content = JSON.stringify({ name: "AgentActivity", props: JSON.stringify(fitted) });
    if (encoder.encode(content).byteLength <= 4096) return fitted;
  }
  // A very long translation can exhaust the remaining budget. Keep every portrait.
  return {
    title: props.title,
    subtitle: props.subtitle,
    activeCount: props.activeCount,
    updatedAt: props.updatedAt,
    urlScheme,
    activities: liveActivityRows(props.activities, 8, true),
  };
}

export function agentActivityWidgetTimeline(
  source: AgentActivityWidgetSource,
  now: number,
  resolve: MessageResolver = mSource,
  urlScheme?: string,
) {
  const updatedAt = new Date(now).toISOString();
  const schemeField = urlScheme ? { urlScheme } : {};
  if (source.kind !== "snapshot" || !source.aggregate) {
    const props: AgentActivityProps = {
      text: agentActivityText(0, resolve),
      ...schemeField,
      title: "Wade",
      subtitle:
        source.kind === "signed-out"
          ? resolve(msg`Sign in to ${{ product: "T3 Connect" }} to see agents`)
          : source.kind === "no-environments"
            ? resolve(msg("Connect an environment to see agents"))
            : source.kind === "unavailable"
              ? resolve(msg`Couldn't reach ${{ product: "T3 Connect" }}`)
              : source.kind === "loading"
                ? resolve(msg("Loading agents…"))
                : resolve(msg("No active agents")),
      activeCount: 0,
      updatedAt,
      activities: [],
    };
    return [{ date: new Date(now), props }];
  }

  const { aggregate } = source;
  const props: AgentActivityProps = {
    text: agentActivityText(Math.max(aggregate.activeCount, aggregate.activities.length), resolve),
    ...schemeField,
    title: aggregate.title,
    subtitle: aggregate.subtitle,
    activeCount: aggregate.activeCount,
    updatedAt: aggregate.updatedAt,
    activities: aggregate.activities.map((row) => ({
      ...row,
      leadAvatar: leadAvatar(row.threadId),
    })),
  };
  const hasInFlightRows = props.activities.some(
    (row) => row.phase !== "completed" && row.phase !== "failed",
  );
  if (!hasInFlightRows) {
    return [{ date: new Date(now), props }];
  }
  const staleProps: AgentActivityProps = {
    ...props,
    activities: props.activities.map((row) =>
      row.phase === "completed" || row.phase === "failed"
        ? row
        : { ...row, phase: "stale", status: resolve(msg("Out of date")) },
    ),
  };
  return [
    { date: new Date(now), props },
    { date: new Date(now + AGENT_ACTIVITY_WIDGET_STALE_AFTER_MS), props: staleProps },
  ];
}
