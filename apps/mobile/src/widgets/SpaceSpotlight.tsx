import { Ellipse, HStack, Image, Text, VStack, ZStack } from "@expo/ui/swift-ui";
import {
  accessibilityHidden,
  aspectRatio,
  containerBackground,
  font,
  foregroundStyle,
  frame,
  layoutPriority,
  lineLimit,
  minimumScaleFactor,
  multilineTextAlignment,
  opacity,
  resizable,
  strokeBorder,
  widgetAccentedRenderingMode,
  widgetURL,
} from "@expo/ui/swift-ui/modifiers";
import { createWidget, type WidgetEnvironment } from "expo-widgets";

import type { AgentActivityPhase, AgentActivityProps } from "./AgentActivity";

export function SpaceSpotlight(
  publishedProps: Partial<AgentActivityProps> | undefined,
  environment: WidgetEnvironment,
) {
  "widget";

  const gallery = publishedProps === undefined;
  const props = publishedProps ?? {};
  const text = props.text;
  const priority = (phase: AgentActivityPhase) => {
    if (phase === "waiting_for_approval" || phase === "waiting_for_input") return 0;
    if (phase === "failed") return 1;
    if (phase === "running" || phase === "starting") return 2;
    return 3;
  };
  const row = [...(props.activities ?? [])].sort(
    (a, b) => priority(a.phase) - priority(b.phase),
  )[0];
  const phase = gallery ? "waiting_for_approval" : row?.phase;
  const title = gallery ? "Moon map" : row?.threadTitle;
  const avatar = gallery ? 13 : (row?.leadAvatar ?? 0);
  const link = row?.deepLink;
  const status =
    phase &&
    {
      waiting_for_approval: text?.approval ?? row?.status ?? "Approval",
      waiting_for_input: text?.input ?? row?.status,
      starting: text?.connecting ?? row?.status,
      running: text?.working ?? row?.status,
      failed: text?.failed ?? row?.status,
      completed: text?.done ?? row?.status,
      stale: text?.outOfDate ?? "Out of date",
    }[phase];
  const empty =
    props.subtitle ??
    (props.activities === undefined
      ? "Open Wade to load agent activity"
      : (text?.noActiveAgents ?? "No active agents"));

  const dark = environment.colorScheme === "dark";
  const mono =
    environment.widgetRenderingMode === "accented" ||
    environment.widgetRenderingMode === "vibrant" ||
    environment.isLuminanceReduced;
  const primary = { type: "hierarchical", style: "primary" } as const;
  const coat = Math.floor(avatar / 6);
  const wash = ["#ddf8f3", "#e7f2ff", "#f2ecff", "#ffede5"][coat];
  const ink = dark
    ? ["#7de4d6", "#9ac7ff", "#ccb6ff", "#ffb8a1"][coat]
    : ["#006d61", "#2559aa", "#6641b1", "#9b412c"][coat];
  const alert =
    phase === "waiting_for_approval" || phase === "waiting_for_input" || phase === "failed";
  const accent = mono ? primary : alert ? (dark ? "#ffbb86" : "#ac410f") : (ink ?? primary);

  return (
    <VStack
      spacing={2}
      modifiers={[
        containerBackground(dark ? "#18242d" : (wash ?? "#edf5fa"), "widget"),
        ...(link?.startsWith("/") && !link.startsWith("//")
          ? [widgetURL(`${props.urlScheme ?? "t3code"}://${link.slice(1)}`)]
          : []),
      ]}
    >
      <ZStack alignment="topTrailing" modifiers={[accessibilityHidden()]}>
        <ZStack alignment="bottom">
          <Ellipse
            modifiers={[
              frame({ height: 16 }),
              foregroundStyle(dark ? "#40545d" : "#ffffff"),
              strokeBorder({
                shape: "ellipse",
                content: ink ?? primary,
                style: { lineWidth: 1.5 },
              }),
              opacity(mono ? 0.18 : 0.62),
            ]}
          />
          <HStack modifiers={[aspectRatio({ ratio: phase ? 1 : 1.35, contentMode: "fit" })]}>
            <Image
              assetName={phase ? `crew-${avatar}` : "lab-1"}
              modifiers={[resizable(), widgetAccentedRenderingMode("desaturated")]}
            />
          </HStack>
        </ZStack>
        {alert ? (
          <Image
            systemName="exclamationmark.circle.fill"
            size={21}
            modifiers={[foregroundStyle(accent)]}
          />
        ) : null}
      </ZStack>
      <Text
        modifiers={[
          font({ design: "rounded", size: 14, weight: "bold" }),
          foregroundStyle(primary),
          multilineTextAlignment("center"),
          lineLimit(phase ? 1 : 3),
          minimumScaleFactor(0.8),
          layoutPriority(1),
        ]}
      >
        {title ?? empty}
      </Text>
      {phase ? (
        <Text
          modifiers={[
            font({ design: "rounded", size: 11, weight: "semibold" }),
            foregroundStyle(accent),
            lineLimit(1),
            minimumScaleFactor(0.8),
            layoutPriority(1),
          ]}
        >
          {status}
        </Text>
      ) : null}
    </VStack>
  );
}

export default createWidget<Partial<AgentActivityProps>>("SpaceSpotlight", SpaceSpotlight);
