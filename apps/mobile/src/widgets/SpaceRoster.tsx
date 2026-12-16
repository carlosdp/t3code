import { HStack, Image, Link, Spacer, Text, VStack, ZStack } from "@expo/ui/swift-ui";
import {
  accessibilityHidden,
  background,
  clipShape,
  containerBackground,
  font,
  foregroundStyle,
  frame,
  lineLimit,
  minimumScaleFactor,
  multilineTextAlignment,
  padding,
  resizable,
  shapes,
  widgetAccentedRenderingMode,
} from "@expo/ui/swift-ui/modifiers";
import { createWidget, type WidgetEnvironment } from "expo-widgets";

import type { AgentActivityProps, AgentActivityRowProps } from "./AgentActivity";

export function SpaceRoster(
  props: Partial<AgentActivityProps> | undefined,
  environment: WidgetEnvironment,
) {
  "widget";

  const text = props?.text;
  const heading = text?.labRoster ?? "Lab roster";
  const outOfDate = text?.outOfDate ?? "Out of date";
  const empty =
    props?.subtitle ??
    (props?.activities
      ? (text?.noActiveAgents ?? "No active agents")
      : (text?.connecting ?? "Connecting"));
  const dark = environment.colorScheme === "dark";
  const tinted =
    environment.widgetRenderingMode === "accented" ||
    environment.widgetRenderingMode === "vibrant" ||
    environment.isLuminanceReduced;
  const primary = { type: "hierarchical", style: "primary" } as const;
  const secondary = { type: "hierarchical", style: "secondary" } as const;
  const paper = dark ? "#192230" : "#ffffff";
  const phases = {
    waiting_for_approval: {
      priority: 0,
      symbol: "exclamationmark.circle.fill",
      label: text?.approval,
      color: dark ? "#ffcd66" : "#995000",
    },
    waiting_for_input: {
      priority: 0,
      symbol: "questionmark.circle.fill",
      label: text?.input,
      color: dark ? "#cbb5ff" : "#6941bf",
    },
    failed: {
      priority: 1,
      symbol: "xmark.circle.fill",
      label: text?.failed,
      color: dark ? "#ffaaa4" : "#b3273b",
    },
    running: {
      priority: 2,
      symbol: "bolt.circle.fill",
      label: text?.working,
      color: dark ? "#86d7ff" : "#09639d",
    },
    starting: {
      priority: 2,
      symbol: "ellipsis.circle.fill",
      label: text?.connecting,
      color: dark ? "#86d7ff" : "#09639d",
    },
    completed: {
      priority: 3,
      symbol: "checkmark.circle.fill",
      label: text?.done,
      color: dark ? "#71e4ca" : "#007460",
    },
    stale: {
      priority: 3,
      symbol: "clock.fill",
      label: outOfDate,
      color: dark ? "#b3bed0" : "#596579",
    },
  } as const;

  type Lead = Pick<
    AgentActivityRowProps,
    "threadTitle" | "phase" | "status" | "leadAvatar" | "deepLink"
  >;
  const sample = (
    threadTitle: string,
    phase: Lead["phase"],
    status: string,
    leadAvatar: number,
  ): Lead => ({
    threadTitle,
    phase,
    status,
    leadAvatar,
    deepLink: "",
  });
  const rows: readonly Lead[] =
    props === undefined
      ? [
          sample("Moon map", "waiting_for_approval", "Approval", 13),
          sample("Orbit sync", "running", "Working", 4),
          sample("Lab notes", "completed", "Done", 18),
        ]
      : (props.activities ?? []);
  const shown = [...rows]
    .sort((a, b) => phases[a.phase].priority - phases[b.phase].priority)
    .slice(0, 3);
  const waiting = rows.filter((row) => phases[row.phase].priority === 0).length;
  const active =
    props?.activeCount ??
    rows.filter((row) => row.phase === "running" || row.phase === "starting").length;
  const summary = waiting
    ? (text?.needYou?.[String(waiting)] ?? `${waiting} need${waiting === 1 ? "s" : ""} you`)
    : rows.some((row) => row.phase === "stale")
      ? outOfDate
      : active
        ? (text?.active?.[String(active)] ?? `${active} active`)
        : "";

  const renderLead = (row: Lead, index: number) => {
    const phase = phases[row.phase];
    const ink = tinted ? primary : phase.color;
    const avatar = row.leadAvatar ?? index * 7;
    const rim = ["#27b7a4", "#568bec", "#9575dd", "#e78160"][Math.floor(avatar / 6)] ?? paper;
    const card = (
      <VStack
        key={row.threadTitle}
        spacing={2}
        modifiers={[frame({ minWidth: 0, maxWidth: Infinity })]}
      >
        <ZStack alignment="bottomTrailing" modifiers={[accessibilityHidden()]}>
          <HStack
            modifiers={[
              frame({ width: 54, height: 54 }),
              clipShape("circle"),
              padding({ all: 2 }),
              background(
                tinted ? { type: "hierarchical", style: "quaternary" } : paper,
                shapes.circle(),
              ),
              padding({ all: 2 }),
              background(tinted ? secondary : rim, shapes.circle()),
            ]}
          >
            <Image
              assetName={`lead-${avatar}`}
              modifiers={[resizable(), widgetAccentedRenderingMode("accentedDesaturated")]}
            />
          </HStack>
          <HStack
            modifiers={[
              frame({ width: 17, height: 17 }),
              foregroundStyle(ink),
              padding({ all: 2 }),
              background(
                tinted ? { type: "hierarchical", style: "quaternary" } : paper,
                shapes.circle(),
              ),
            ]}
          >
            <Image systemName={phase.symbol} modifiers={[resizable()]} />
          </HStack>
        </ZStack>
        <Text
          modifiers={[
            font({ size: 13, weight: "bold", design: "rounded" }),
            foregroundStyle(primary),
            lineLimit(1),
            minimumScaleFactor(0.85),
          ]}
        >
          {row.threadTitle}
        </Text>
        <Text
          modifiers={[
            font({ size: 11, weight: "semibold" }),
            foregroundStyle(ink),
            lineLimit(1),
            minimumScaleFactor(0.8),
          ]}
        >
          {phase.label ?? row.status}
        </Text>
      </VStack>
    );
    return row.deepLink.startsWith("/") && !row.deepLink.startsWith("//") ? (
      <Link
        key={row.deepLink}
        destination={`${props?.urlScheme ?? "t3code"}://${row.deepLink.slice(1)}`}
      >
        {card}
      </Link>
    ) : (
      card
    );
  };

  return (
    <VStack
      spacing={2}
      modifiers={[
        containerBackground(
          {
            type: "linearGradient",
            colors: dark ? ["#142a32", "#201e35"] : ["#e6fbf5", "#f6f2ff"],
            startPoint: { x: 0, y: 0 },
            endPoint: { x: 1, y: 1 },
          },
          "widget",
        ),
      ]}
    >
      <HStack spacing={5}>
        <Image
          systemName="flask.fill"
          size={13}
          modifiers={[
            foregroundStyle(tinted ? primary : dark ? "#71e4ca" : "#007460"),
            accessibilityHidden(),
          ]}
        />
        <Text
          modifiers={[
            font({ size: 15, weight: "heavy", design: "rounded" }),
            lineLimit(1),
            minimumScaleFactor(0.8),
          ]}
        >
          {heading}
        </Text>
        <Spacer minLength={0} />
        <Text
          modifiers={[
            font({ size: 12, weight: "semibold" }),
            foregroundStyle(secondary),
            lineLimit(1),
            minimumScaleFactor(0.8),
          ]}
        >
          {summary}
        </Text>
      </HStack>
      <Spacer minLength={0} />
      {shown.length ? (
        <HStack spacing={6}>{shown.map(renderLead)}</HStack>
      ) : (
        <Text
          modifiers={[
            font({ size: 15, weight: "medium" }),
            foregroundStyle(secondary),
            lineLimit(3),
            multilineTextAlignment("center"),
          ]}
        >
          {empty}
        </Text>
      )}
      <Spacer minLength={0} />
    </VStack>
  );
}

export default createWidget<Partial<AgentActivityProps>>("SpaceRoster", SpaceRoster);
