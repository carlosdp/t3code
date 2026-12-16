import { Ellipse, HStack, Image, Spacer, Text, VStack, ZStack } from "@expo/ui/swift-ui";
import {
  accessibilityHidden,
  aspectRatio,
  background,
  containerBackground,
  font,
  foregroundStyle,
  frame,
  layoutPriority,
  lineLimit,
  minimumScaleFactor,
  opacity,
  padding,
  resizable,
  shapes,
  strokeBorder,
  widgetAccentedRenderingMode,
  widgetURL,
} from "@expo/ui/swift-ui/modifiers";
import { createWidget, type WidgetEnvironment } from "expo-widgets";

import type { AgentActivityPhase, AgentActivityProps } from "./AgentActivity";

export function SpaceWorkbench(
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
  const rows = [...(props.activities ?? [])].sort((a, b) => priority(a.phase) - priority(b.phase));
  const row = rows[0];
  const phase = gallery ? "running" : row?.phase;
  const title = gallery ? "Orbit sync" : row?.threadTitle;
  const link = row?.deepLink;
  const status =
    phase &&
    {
      waiting_for_approval: text?.approval ?? row?.status,
      waiting_for_input: text?.input ?? row?.status,
      starting: text?.connecting ?? row?.status,
      running: text?.working ?? row?.status ?? "Working",
      failed: text?.failed ?? row?.status,
      completed: text?.done ?? row?.status,
      stale: text?.outOfDate ?? "Out of date",
    }[phase];
  const empty =
    props.subtitle ??
    (props.activities === undefined
      ? "Open Wade to load agent activity"
      : (text?.noActiveAgents ?? "No active agents"));
  // Expiry changes the rows to stale but leaves the snapshot's original count intact.
  const count = gallery
    ? 2
    : rows.some((item) => item.phase === "stale")
      ? 0
      : (props.activeCount ??
        rows.filter((item) => item.phase !== "failed" && item.phase !== "completed").length);
  const leads = gallery
    ? [
        { key: "orbit", avatar: 4 },
        { key: "lunar", avatar: 13 },
      ]
    : rows.slice(0, 2).map((item) => ({
        key: `${item.environmentId}:${item.threadId}`,
        avatar: item.leadAvatar ?? 0,
      }));

  const dark = environment.colorScheme === "dark";
  const mono =
    environment.widgetRenderingMode === "accented" ||
    environment.widgetRenderingMode === "vibrant" ||
    environment.isLuminanceReduced;
  const primary = { type: "hierarchical", style: "primary" } as const;
  const secondary = { type: "hierarchical", style: "secondary" } as const;
  const alert =
    phase === "waiting_for_approval" || phase === "waiting_for_input" || phase === "failed";
  const activeColor = mono ? primary : dark ? "#7de4d6" : "#006d61";
  const alertColor = mono ? primary : dark ? "#ffbb86" : "#ac410f";
  const floor = dark ? "#374d5a" : "#ffffff";
  const art = (name: string, ratio: number) => (
    <HStack modifiers={[aspectRatio({ ratio, contentMode: "fit" })]}>
      <Image
        assetName={name}
        modifiers={[resizable(), widgetAccentedRenderingMode("desaturated")]}
      />
    </HStack>
  );

  return (
    <VStack
      spacing={5}
      modifiers={[
        containerBackground(dark ? "#18242d" : "#e5f3fa", "widget"),
        ...(link?.startsWith("/") && !link.startsWith("//")
          ? [widgetURL(`${props.urlScheme ?? "t3code"}://${link.slice(1)}`)]
          : []),
      ]}
    >
      <ZStack alignment="bottom" modifiers={[accessibilityHidden()]}>
        <Ellipse
          modifiers={[frame({ height: 32 }), foregroundStyle(floor), opacity(mono ? 0.1 : 0.85)]}
        />
        <HStack alignment="bottom" spacing={0} modifiers={[padding({ bottom: 14 })]}>
          {art("lab-0", 1.35)}
          <Spacer minLength={leads.length > 1 ? 92 : 48} />
          {art("lab-3", 1.35)}
        </HStack>
        <HStack alignment="bottom" spacing={-3}>
          {leads.length === 0 ? art("lab-1", 1.35) : null}
          {leads.map(({ avatar, key }) => (
            <ZStack key={key} alignment="bottom" modifiers={[frame({ maxWidth: 92 })]}>
              <Ellipse
                modifiers={[
                  frame({ height: 14 }),
                  foregroundStyle(floor),
                  strokeBorder({
                    shape: "ellipse",
                    content: mono
                      ? primary
                      : (["#27b7a4", "#568bec", "#9575dd", "#e78160"][Math.floor(avatar / 6)] ??
                        primary),
                    style: { lineWidth: 2 },
                  }),
                  opacity(mono ? 0.28 : 1),
                ]}
              />
              {art(`crew-${avatar}`, 1)}
            </ZStack>
          ))}
        </HStack>
      </ZStack>
      <HStack
        spacing={8}
        modifiers={[
          padding({ horizontal: 10, vertical: 4 }),
          ...(mono
            ? []
            : [
                background(
                  dark ? "#253842" : "#ffffff",
                  shapes.roundedRectangle({ cornerRadius: 12 }),
                ),
              ]),
          layoutPriority(1),
        ]}
      >
        {alert ? (
          <Image
            systemName="exclamationmark.circle.fill"
            size={17}
            modifiers={[foregroundStyle(alertColor)]}
          />
        ) : null}
        <VStack alignment="leading" spacing={0}>
          <Text
            modifiers={[
              font({ design: "rounded", size: 14, weight: "bold" }),
              foregroundStyle(primary),
              lineLimit(phase ? 1 : 2),
              minimumScaleFactor(0.85),
            ]}
          >
            {title ?? empty}
          </Text>
          {phase ? (
            <Text
              modifiers={[
                font({ size: 11, weight: "semibold" }),
                foregroundStyle(alert ? alertColor : secondary),
                lineLimit(1),
                minimumScaleFactor(0.8),
              ]}
            >
              {status}
            </Text>
          ) : null}
        </VStack>
        <Spacer minLength={0} />
        {phase && count > 0 ? (
          <Text
            modifiers={[
              font({ design: "rounded", size: 12, weight: "bold" }),
              foregroundStyle(activeColor),
              lineLimit(1),
              minimumScaleFactor(0.8),
              layoutPriority(1),
            ]}
          >
            {text?.active?.[String(count)] ?? `${count} active`}
          </Text>
        ) : null}
      </HStack>
    </VStack>
  );
}

export default createWidget<Partial<AgentActivityProps>>("SpaceWorkbench", SpaceWorkbench);
