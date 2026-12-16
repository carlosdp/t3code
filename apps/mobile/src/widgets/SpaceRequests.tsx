import { HStack, Image, Link, Spacer, Text, VStack, ZStack } from "@expo/ui/swift-ui";
import {
  accessibilityHidden,
  background,
  clipShape,
  containerBackground,
  font,
  foregroundStyle,
  frame,
  layoutPriority,
  lineLimit,
  minimumScaleFactor,
  multilineTextAlignment,
  padding,
  resizable,
  shapes,
  widgetAccentedRenderingMode,
} from "@expo/ui/swift-ui/modifiers";
import { createWidget, type WidgetEnvironment } from "expo-widgets";
import type { ReactElement } from "react";

import type { AgentActivityProps, AgentActivityRowProps } from "./AgentActivity";

export function SpaceRequests(
  props: Partial<AgentActivityProps> | undefined,
  environment: WidgetEnvironment,
) {
  "widget";

  const text = props?.text;
  type Lead = Pick<
    AgentActivityRowProps,
    "threadTitle" | "projectTitle" | "phase" | "status" | "leadAvatar" | "deepLink"
  >;
  const sample = (
    threadTitle: string,
    projectTitle: string,
    phase: Lead["phase"],
    status: string,
    leadAvatar: number,
  ): Lead => ({
    threadTitle,
    projectTitle,
    phase,
    status,
    leadAvatar,
    deepLink: "",
  });
  const rows: readonly Lead[] =
    props === undefined
      ? [
          sample("Launch checklist", "Orbiter", "waiting_for_approval", "Approval", 18),
          sample("Calibrate sensors", "Rover", "waiting_for_input", "Input", 7),
          sample("Publish moon map", "Atlas", "waiting_for_approval", "Approval", 4),
        ]
      : (props.activities ?? []);
  const waiting = rows.filter(
    (row) => row.phase === "waiting_for_approval" || row.phase === "waiting_for_input",
  );
  const requests = [...waiting, ...rows.filter((row) => row.phase === "failed")];
  const hero = requests[0];
  const stale = rows.find((row) => row.phase === "stale");
  const heading = text?.handsUp ?? "Hands up";
  const summary = stale
    ? (text?.outOfDate ?? "Out of date")
    : (text?.needYou?.[String(requests.length)] ??
      `${requests.length} need${requests.length === 1 ? "s" : ""} you`);
  const solo = requests.length === 1;
  const dense = requests.length >= 4;
  const dark = environment.colorScheme === "dark";
  const tinted =
    environment.widgetRenderingMode === "accented" ||
    environment.widgetRenderingMode === "vibrant" ||
    environment.isLuminanceReduced;
  const primary = { type: "hierarchical", style: "primary" } as const;
  const secondary = { type: "hierarchical", style: "secondary" } as const;
  const faint = { type: "hierarchical", style: "quaternary" } as const;
  const accent = tinted ? primary : dark ? "#ffca73" : "#9c480d";
  const clear = tinted ? primary : dark ? "#73e7c4" : "#007460";
  const title = (size: number) => font({ size, weight: "bold", design: "rounded" });
  const artwork = [resizable(), widgetAccentedRenderingMode("accentedDesaturated")];
  const status = (row: Lead) => {
    if (row.phase === "failed") return text?.failed ?? row.status;
    if (row.phase === "waiting_for_input") return text?.input ?? row.status;
    return text?.approval ?? row.status;
  };
  const link = (row: Lead, content: ReactElement) =>
    row.deepLink.startsWith("/") && !row.deepLink.startsWith("//") ? (
      <Link
        key={row.deepLink}
        destination={`${props?.urlScheme ?? "t3code"}://${row.deepLink.slice(1)}`}
      >
        {content}
      </Link>
    ) : (
      content
    );

  const renderCrew = (lead: Lead, size: number) => (
    <ZStack alignment="topTrailing" modifiers={[accessibilityHidden()]}>
      <HStack modifiers={[frame({ width: size, height: size })]}>
        <Image assetName={`crew-${lead.leadAvatar ?? 0}`} modifiers={artwork} />
      </HStack>
      <HStack
        modifiers={[
          frame({ width: size * 0.22, height: size * 0.22 }),
          background(tinted ? faint : "#ffcb47", shapes.circle()),
        ]}
      >
        <Text
          modifiers={[
            font({ size: size * 0.18, weight: "black", design: "rounded" }),
            foregroundStyle(tinted ? primary : "#553211"),
          ]}
        >
          !
        </Text>
      </HStack>
    </ZStack>
  );

  const renderHero = (lead: Lead) => {
    const details = (
      <VStack alignment={solo ? "center" : "leading"} spacing={dense ? 3 : 6}>
        <Text modifiers={[title(12), foregroundStyle(secondary), lineLimit(1)]}>
          {lead.projectTitle}
        </Text>
        <Text
          modifiers={[
            title(dense ? 17 : 21),
            foregroundStyle(primary),
            multilineTextAlignment(solo ? "center" : "leading"),
            lineLimit(2),
            minimumScaleFactor(0.8),
          ]}
        >
          {lead.threadTitle}
        </Text>
        <HStack
          spacing={5}
          modifiers={[
            foregroundStyle(accent),
            padding({ horizontal: 10, vertical: 4 }),
            background(tinted ? faint : dark ? "#53371e" : "#ffe4af", shapes.capsule()),
          ]}
        >
          <Text modifiers={[title(14), lineLimit(1), minimumScaleFactor(0.8)]}>{status(lead)}</Text>
          <Image systemName="chevron.right" size={11} modifiers={[accessibilityHidden()]} />
        </HStack>
      </VStack>
    );
    return link(
      lead,
      solo ? (
        <VStack spacing={6}>
          {renderCrew(lead, 145)}
          {details}
        </VStack>
      ) : (
        <HStack spacing={12} modifiers={[frame({ maxWidth: Infinity, alignment: "leading" })]}>
          {renderCrew(lead, dense ? 86 : 124)}
          {details}
        </HStack>
      ),
    );
  };
  const renderRow = (row: Lead) =>
    link(
      row,
      <HStack
        key={row.threadTitle}
        spacing={8}
        modifiers={[
          padding({ horizontal: 9, vertical: dense ? 3 : 7 }),
          background(
            tinted ? faint : dark ? "#34323e" : "#ffffff",
            shapes.roundedRectangle({ cornerRadius: 16 }),
          ),
        ]}
      >
        <HStack
          modifiers={[
            frame({ width: dense ? 30 : 36, height: dense ? 30 : 36 }),
            clipShape("circle"),
            accessibilityHidden(),
          ]}
        >
          <Image assetName={`lead-${row.leadAvatar ?? 0}`} modifiers={artwork} />
        </HStack>
        <Text
          modifiers={[title(14), foregroundStyle(primary), lineLimit(1), minimumScaleFactor(0.85)]}
        >
          {row.threadTitle}
        </Text>
        <Spacer minLength={0} />
        <Text
          modifiers={[
            title(12),
            foregroundStyle(accent),
            lineLimit(1),
            minimumScaleFactor(0.8),
            layoutPriority(1),
          ]}
        >
          {status(row)}
        </Text>
        <Image
          systemName="chevron.right"
          size={11}
          modifiers={[foregroundStyle(secondary), accessibilityHidden()]}
        />
      </HStack>,
    );

  const renderQuiet = () => {
    const lead = stale ?? rows[0];
    const message = !lead
      ? (props?.subtitle ??
        (props?.activities
          ? (text?.noActiveAgents ?? "No active agents")
          : (text?.connecting ?? "Connecting")))
      : stale
        ? (text?.statusOutOfDate ?? "Agent status out of date")
        : (text?.allClear ?? "All clear");
    return (
      <VStack spacing={12}>
        {lead ? (
          <HStack modifiers={[frame({ width: 154, height: 154 }), accessibilityHidden()]}>
            <Image assetName={`crew-${lead.leadAvatar ?? 0}`} modifiers={artwork} />
          </HStack>
        ) : null}
        <Image
          systemName={!lead ? "flask" : stale ? "clock.arrow.circlepath" : "checkmark.seal.fill"}
          size={30}
          modifiers={[foregroundStyle(!lead || stale ? secondary : clear), accessibilityHidden()]}
        />
        <Text
          modifiers={[
            title(19),
            lineLimit(3),
            minimumScaleFactor(0.8),
            multilineTextAlignment("center"),
          ]}
        >
          {message}
        </Text>
      </VStack>
    );
  };

  return (
    <VStack
      spacing={dense ? 3 : 5}
      modifiers={[
        containerBackground(
          {
            type: "linearGradient",
            colors: hero
              ? dark
                ? ["#37271f", "#211e30"]
                : ["#fff2cc", "#ffe8e0"]
              : dark
                ? ["#142f33", "#202131"]
                : ["#ddf9f1", "#edf3ff"],
            startPoint: { x: 0, y: 0 },
            endPoint: { x: 0.8, y: 1 },
          },
          "widget",
        ),
      ]}
    >
      <HStack spacing={6}>
        <Image
          systemName="hand.raised.fill"
          size={16}
          modifiers={[foregroundStyle(hero ? accent : secondary), accessibilityHidden()]}
        />
        <Text modifiers={[title(17), lineLimit(1), minimumScaleFactor(0.8)]}>{heading}</Text>
        <Spacer minLength={0} />
        {hero ? (
          <Text
            modifiers={[title(13), foregroundStyle(accent), lineLimit(1), minimumScaleFactor(0.8)]}
          >
            {summary}
          </Text>
        ) : null}
      </HStack>
      <Spacer minLength={0} />
      {hero ? renderHero(hero) : renderQuiet()}
      <Spacer minLength={0} />
      {requests.slice(1).map(renderRow)}
    </VStack>
  );
}

export default createWidget<Partial<AgentActivityProps>>("SpaceRequests", SpaceRequests);
