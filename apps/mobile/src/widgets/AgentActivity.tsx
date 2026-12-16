import { HStack, Image, Link, Spacer, Text, VStack, ZStack } from "@expo/ui/swift-ui";
import type { ComponentProps, ReactElement } from "react";
import {
  accessibilityElement,
  accessibilityHidden,
  accessibilityLabel,
  activityBackgroundTint,
  allowsTightening,
  background,
  clipShape,
  font,
  foregroundStyle,
  frame,
  layoutPriority,
  lineLimit,
  minimumScaleFactor,
  opacity,
  padding,
  resizable,
  saturation,
  shapes,
  widgetAccentedRenderingMode,
  widgetURL,
} from "@expo/ui/swift-ui/modifiers";
import {
  createLiveActivity,
  type LiveActivityComponent,
  type LiveActivityLayout,
} from "expo-widgets";

type LiveActivityEnvironment = Parameters<LiveActivityComponent<AgentActivityProps>>[1];

export type AgentActivityPhase =
  | "starting"
  | "running"
  | "waiting_for_approval"
  | "waiting_for_input"
  | "completed"
  | "failed"
  | "stale";

export interface AgentActivityRowProps {
  readonly leadAvatar?: number;
  readonly environmentId: string;
  readonly threadId: string;
  readonly projectTitle: string;
  readonly threadTitle: string;
  readonly modelTitle: string;
  readonly phase: AgentActivityPhase;
  readonly status: string;
  readonly updatedAt: string;
  readonly deepLink: string;
}

/**
 * Copy for the widget extension, which runs without the app's catalogs. Count-keyed tables hold
 * one string per count. Live Activities updated by push have none and fall back to English.
 */
export interface AgentActivityText {
  readonly labRoster: string;
  readonly handsUp: string;
  readonly allClear: string;
  readonly working: string;
  readonly connecting: string;
  readonly outOfDate: string;
  readonly failed: string;
  readonly done: string;
  readonly workFailed: string;
  readonly workCompleted: string;
  readonly statusOutOfDate: string;
  readonly approval: string;
  readonly input: string;
  readonly noActiveAgents: string;
  readonly activeAgents: Readonly<Record<string, string>>;
  readonly active: Readonly<Record<string, string>>;
  readonly needAttention: Readonly<Record<string, string>>;
  readonly needYou: Readonly<Record<string, string>>;
}

export interface AgentActivityProps {
  readonly text?: AgentActivityText;
  readonly urlScheme?: string;
  readonly title: string;
  readonly subtitle: string;
  readonly activeCount: number;
  readonly updatedAt: string;
  readonly activities: ReadonlyArray<AgentActivityRowProps>;
}

// Widget serialization excludes module helpers; use only imported view/modifier factories.
function AgentActivity(
  props: AgentActivityProps,
  environment: LiveActivityEnvironment,
): LiveActivityLayout {
  "widget";

  type Phase = AgentActivityPhase;
  type Style = Parameters<typeof foregroundStyle>[0];
  type SFName = NonNullable<ComponentProps<typeof Image>["systemName"]>;
  interface Lead {
    readonly key: string;
    readonly order: number;
    readonly phase: Phase;
    readonly inFlight: boolean;
    readonly title: string;
    readonly meta: string;
    readonly status: string;
    readonly avatar: number;
    readonly url: string | null;
  }
  interface Size {
    readonly face: number;
    readonly title: number;
    readonly meta: number;
    readonly status: number;
    readonly gap: number;
  }

  const text = props.text;
  // Pushed updates carry no catalog, so they read the server's English words.
  const english = {
    labRoster: "Lab roster",
    handsUp: "Hands up",
    allClear: "All clear",
    workFailed: "Agent work failed",
    noActiveAgents: "No active agents",
    outOfDate: "Out of date",
    approval: "Approval",
    input: "Input",
    failed: "Failed",
    done: "Done",
    connecting: "Connecting",
    working: "Working",
  };
  const scheme = (typeof props.urlScheme === "string" && props.urlScheme.trim()) || "wade";
  const home = `${scheme}://`;
  const tinted =
    environment.widgetRenderingMode === "accented" ||
    environment.widgetRenderingMode === "vibrant" ||
    environment.isLuminanceReduced === true;
  const lockDark = environment.colorScheme !== "light";
  const primary = { type: "hierarchical", style: "primary" } as const;
  const secondary = { type: "hierarchical", style: "secondary" } as const;
  const faint = { type: "hierarchical", style: "quaternary" } as const;
  const coats = ["#27b7a4", "#568bec", "#9575dd", "#e78160"];

  const str = (value: unknown) => (typeof value === "string" ? value.trim() : "");
  const isAttention = (phase: Phase) =>
    phase === "waiting_for_approval" || phase === "waiting_for_input";
  const rank = (phase: Phase) =>
    isAttention(phase)
      ? 0
      : phase === "stale"
        ? 2
        : phase === "failed"
          ? 3
          : phase === "completed"
            ? 4
            : 1;
  const ink = (phase: Phase, dark: boolean): Style => {
    if (tinted) return primary;
    switch (phase) {
      case "waiting_for_approval":
        return dark ? "#ffcd66" : "#995000";
      case "waiting_for_input":
        return dark ? "#cbb5ff" : "#6941bf";
      case "failed":
        return dark ? "#ffaaa4" : "#b3273b";
      case "completed":
        return dark ? "#71e4ca" : "#007460";
      case "stale":
        return dark ? "#b3bed0" : "#596579";
      default:
        return dark ? "#86d7ff" : "#09639d";
    }
  };
  const symbol = (phase: Phase): SFName => {
    switch (phase) {
      case "waiting_for_approval":
        return "exclamationmark.circle.fill";
      case "waiting_for_input":
        return "questionmark.circle.fill";
      case "failed":
        return "xmark.circle.fill";
      case "completed":
        return "checkmark.circle.fill";
      case "stale":
        return "clock.fill";
      case "starting":
        return "ellipsis.circle.fill";
      default:
        return "bolt.circle.fill";
    }
  };
  const statusFor = (phase: Phase, reported: string) => {
    switch (phase) {
      case "waiting_for_approval":
        return text?.approval ?? (reported || english.approval);
      case "waiting_for_input":
        return text?.input ?? (reported || english.input);
      case "failed":
        return text?.failed ?? (reported || english.failed);
      case "completed":
        return text?.done ?? (reported || english.done);
      case "stale":
        return text?.outOfDate ?? english.outOfDate;
      case "starting":
        return text?.connecting ?? (reported || english.connecting);
      default:
        return text?.working ?? (reported || english.working);
    }
  };
  // Mirrors @t3tools/shared/leadAvatar for pushes that predate portraits.
  const portraitFor = (avatar: unknown, threadId: string, order: number) => {
    if (typeof avatar === "number" && Number.isInteger(avatar) && avatar >= 0 && avatar < 24) {
      return avatar;
    }
    if (!threadId) return (order * 7) % 24;
    let hash = 2166136261;
    for (let i = 0; i < threadId.length; i++) {
      hash = Math.imul(hash ^ threadId.charCodeAt(i), 16777619);
    }
    hash ^= hash >>> 16;
    hash = Math.imul(hash, 0x85ebca6b);
    hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
    return ((hash ^ (hash >>> 16)) >>> 0) % 24;
  };

  // Pushes can omit fields to fit APNs limits; only the priority row is sure to carry a link.
  const incoming: ReadonlyArray<Partial<AgentActivityRowProps> | null | undefined> = Array.isArray(
    props.activities,
  )
    ? props.activities
    : [];
  const keys = new Set<string>();
  const leads: Lead[] = [];
  incoming.forEach((row, order) => {
    if (!row || typeof row !== "object") return;
    const reported: Phase = str(row.phase) ? (row.phase as Phase) : "running";
    const inFlight = reported !== "completed" && reported !== "failed";
    // Expiry outranks every in-flight phase: nothing can vouch the agent still works.
    const phase: Phase = environment.isStale && inFlight ? "stale" : reported;
    const threadId = str(row.threadId);
    const identity = threadId ? `${str(row.environmentId)}/${threadId}` : `#${order}`;
    const key = keys.has(identity) ? `${identity}#${order}` : identity;
    keys.add(key);
    const path = str(row.deepLink);
    leads.push({
      key,
      order,
      phase,
      inFlight,
      title: str(row.threadTitle) || str(row.projectTitle) || str(props.title) || "Wade",
      meta: [str(row.projectTitle), str(row.modelTitle)].filter(Boolean).join(" · "),
      status: statusFor(phase, str(row.status)),
      avatar: portraitFor(row.leadAvatar, threadId, order),
      url: path.startsWith("/") && !path.startsWith("//") ? `${scheme}://${path.slice(1)}` : null,
    });
  });
  // In-flight rows sort first, so trimming to ten never hides an agent behind a finished one.
  const ordered = [...leads].sort((a, b) => rank(a.phase) - rank(b.phase) || a.order - b.order);
  const shown = ordered.slice(0, 10);
  const hero = shown[0];
  const inFlightCount = leads.filter((lead) => lead.inFlight).length;
  const reportedActive =
    typeof props.activeCount === "number" && Number.isFinite(props.activeCount)
      ? Math.floor(props.activeCount)
      : 0;
  const activeCount = Math.max(reportedActive, inFlightCount);
  // Counts agents the payload trimmed as well as rows past the tenth.
  const hidden = Math.max(0, activeCount + leads.length - inFlightCount - shown.length);
  const attention = leads.filter((lead) => isAttention(lead.phase));
  const stale = leads.some((lead) => lead.phase === "stale");
  const anyFailed = leads.some((lead) => lead.phase === "failed");
  const allDone = activeCount === 0 && leads.length > 0;
  const rootUrl = ordered.find((lead) => lead.url)?.url ?? null;
  const rootLink = rootUrl ? [widgetURL(rootUrl)] : [];

  const headerPhase: Phase | null = attention[0]
    ? attention[0].phase
    : stale
      ? "stale"
      : allDone
        ? anyFailed
          ? "failed"
          : "completed"
        : null;
  const headerSymbol: SFName = attention.length
    ? "hand.raised.fill"
    : stale
      ? "clock.fill"
      : allDone
        ? anyFailed
          ? "xmark.octagon.fill"
          : "checkmark.seal.fill"
        : "flask.fill";
  const heading = attention.length
    ? (text?.handsUp ?? english.handsUp)
    : allDone
      ? anyFailed
        ? (text?.workFailed ?? english.workFailed)
        : (text?.allClear ?? english.allClear)
      : (text?.labRoster ?? english.labRoster);
  const summary = attention.length
    ? (text?.needYou?.[String(attention.length)] ??
      `${attention.length} need${attention.length === 1 ? "s" : ""} you`)
    : stale
      ? (text?.outOfDate ?? english.outOfDate)
      : activeCount
        ? (text?.active?.[String(activeCount)] ?? `${activeCount} active`)
        : "";
  const spoken = [heading, summary, hidden ? `+${hidden}` : ""].filter(Boolean).join(", ");
  const empty = str(props.subtitle) || (text?.noActiveAgents ?? english.noActiveAgents);
  const dense = shown.length > 5;
  const headerInk = (dark: boolean): Style =>
    tinted ? primary : headerPhase ? ink(headerPhase, dark) : dark ? "#71e4ca" : "#007460";

  // Heights stay inside the 160 pt Live Activity budget at every count; denser rosters shrink faces.
  const sizeFor = (island: boolean): Size => {
    const count = shown.length;
    if (count <= 1)
      return island
        ? { face: 44, title: 15, meta: 11.5, status: 12, gap: 10 }
        : { face: 54, title: 16, meta: 12, status: 12.5, gap: 12 };
    if (count === 2)
      return island
        ? { face: 26, title: 13, meta: 10.5, status: 11.5, gap: 6 }
        : { face: 34, title: 14, meta: 11.5, status: 12, gap: 8 };
    if (count <= 5) {
      const face = [48, 42, 38][count - 3] ?? 38;
      const title = [13.5, 12.5, 12][count - 3] ?? 12;
      return island
        ? { face: face - 12, title: title - 1, meta: 0, status: 10, gap: 6 }
        : { face, title, meta: 0, status: count === 5 ? 10.5 : 11, gap: count === 5 ? 5 : 8 };
    }
    // The expanded island has no room for a status line under ten faces; badges carry it there.
    return island
      ? { face: 22, title: 10, meta: 0, status: 0, gap: 4 }
      : { face: 24, title: 10.5, meta: 0, status: 9.5, gap: 4 };
  };

  const glyph = (name: SFName, size: number, color: Style) => (
    <HStack modifiers={[foregroundStyle(color), accessibilityHidden()]}>
      <Image systemName={name} size={size} />
    </HStack>
  );

  const face = (lead: Lead, size: number, dark: boolean, badge: boolean) => {
    const paper = tinted ? faint : dark ? "#192230" : "#ffffff";
    const alert = isAttention(lead.phase) || lead.phase === "failed" || lead.phase === "stale";
    const rim: Style = tinted
      ? secondary
      : alert || !badge
        ? ink(lead.phase, dark)
        : (coats[Math.floor(lead.avatar / 6)] ?? secondary);
    const ring = size >= 40 ? 2.5 : size >= 30 ? 2 : 1.5;
    const mark = Math.round(Math.max(10, size * 0.32));
    const portrait = (
      <HStack
        modifiers={[
          frame({ width: size, height: size }),
          clipShape("circle"),
          padding({ all: size >= 30 ? 2 : 1 }),
          background(paper, shapes.circle()),
          padding({ all: ring }),
          background(rim, shapes.circle()),
          ...(lead.phase === "stale" ? [saturation(0), opacity(0.72)] : []),
          ...(lead.phase === "completed" ? [opacity(0.66)] : []),
        ]}
      >
        <Image
          assetName={`lead-${lead.avatar}`}
          modifiers={[resizable(), widgetAccentedRenderingMode("accentedDesaturated")]}
        />
      </HStack>
    );
    if (!badge) return <HStack modifiers={[accessibilityHidden()]}>{portrait}</HStack>;
    return (
      <ZStack alignment="bottomTrailing" modifiers={[accessibilityHidden()]}>
        {portrait}
        <HStack
          modifiers={[
            frame({ width: mark, height: mark }),
            foregroundStyle(ink(lead.phase, dark)),
            padding({ all: mark >= 14 ? 2 : 1.5 }),
            background(paper, shapes.circle()),
          ]}
        >
          <Image systemName={symbol(lead.phase)} modifiers={[resizable()]} />
        </HStack>
      </ZStack>
    );
  };

  const name = (lead: Lead, size: number, lines: number, color: Style = primary) => (
    <Text
      modifiers={[
        font({ size, weight: "bold", design: "rounded" }),
        foregroundStyle(color),
        lineLimit(lines),
        allowsTightening(true),
      ]}
    >
      {lead.title}
    </Text>
  );
  const details = (lead: Lead, size: number) => (
    <Text modifiers={[font({ size }), foregroundStyle(secondary), lineLimit(1)]}>{lead.meta}</Text>
  );
  const status = (lead: Lead, size: number, dark: boolean) => (
    <Text
      modifiers={[
        font({ size, weight: "semibold" }),
        foregroundStyle(ink(lead.phase, dark)),
        lineLimit(1),
        allowsTightening(true),
      ]}
    >
      {lead.status}
    </Text>
  );
  const pill = (lead: Lead, size: number, dark: boolean) => (
    <HStack
      spacing={3}
      modifiers={[
        padding({ horizontal: size * 0.6, vertical: size * 0.2 }),
        background(faint, shapes.capsule()),
        layoutPriority(1),
      ]}
    >
      {glyph(symbol(lead.phase), size - 1, ink(lead.phase, dark))}
      {status(lead, size, dark)}
    </HStack>
  );
  const describe = (lead: Lead) =>
    accessibilityLabel([lead.title, lead.status, lead.meta].filter(Boolean).join(", "));
  // Rows the payload sent without a link open the app rather than another lead's thread.
  const linked = (lead: Lead, content: ReactElement) => (
    <Link key={lead.key} destination={lead.url ?? home}>
      {content}
    </Link>
  );

  const solo = (lead: Lead, size: Size, dark: boolean) =>
    linked(
      lead,
      <HStack
        spacing={size.gap}
        alignment="center"
        modifiers={[accessibilityElement("ignore"), describe(lead)]}
      >
        {face(lead, size.face, dark, true)}
        <VStack alignment="leading" spacing={3}>
          {name(lead, size.title, 2)}
          {lead.meta ? details(lead, size.meta) : null}
          {pill(lead, size.status, dark)}
        </VStack>
        <Spacer minLength={0} />
      </HStack>,
    );
  const strip = (lead: Lead, size: Size, dark: boolean) =>
    linked(
      lead,
      <HStack
        spacing={size.gap + 2}
        alignment="center"
        modifiers={[accessibilityElement("ignore"), describe(lead)]}
      >
        {face(lead, size.face, dark, true)}
        <VStack alignment="leading" spacing={0}>
          {name(lead, size.title, 1)}
          {lead.meta ? details(lead, size.meta) : null}
        </VStack>
        <Spacer minLength={6} />
        {pill(lead, size.status, dark)}
      </HStack>,
    );
  const tile = (lead: Lead, size: Size, dark: boolean) =>
    linked(
      lead,
      <VStack
        spacing={dense ? 0 : 1}
        modifiers={[
          frame({ minWidth: 0, maxWidth: Infinity }),
          accessibilityElement("ignore"),
          describe(lead),
        ]}
      >
        {face(lead, size.face, dark, true)}
        {size.status
          ? name(lead, size.title, 1)
          : name(lead, size.title, 1, rank(lead.phase) === 1 ? primary : ink(lead.phase, dark))}
        {size.status ? status(lead, size.status, dark) : null}
      </VStack>,
    );
  const filler = (key: string) => (
    <Spacer key={key} minLength={0} modifiers={[frame({ minWidth: 0, maxWidth: Infinity })]} />
  );

  const roster = (island: boolean) => {
    const dark = island || lockDark;
    const size = sizeFor(island);
    if (!hero) {
      return (
        <Text
          modifiers={[
            font({ size: 13, weight: "medium" }),
            foregroundStyle(secondary),
            lineLimit(2),
          ]}
        >
          {empty}
        </Text>
      );
    }
    if (shown.length === 1) return solo(hero, size, dark);
    if (shown.length === 2) {
      return (
        <VStack spacing={island ? 4 : 6}>{shown.map((lead) => strip(lead, size, dark))}</VStack>
      );
    }
    if (shown.length <= 5) {
      return (
        <HStack spacing={size.gap} alignment="top">
          {shown.map((lead) => tile(lead, size, dark))}
        </HStack>
      );
    }
    // Two rows keep every lead visible; the upper row holds the most urgent ones.
    const columns = Math.ceil(shown.length / 2);
    const lower = shown.slice(columns);
    return (
      <VStack spacing={4}>
        <HStack spacing={size.gap} alignment="top">
          {shown.slice(0, columns).map((lead) => tile(lead, size, dark))}
        </HStack>
        <HStack spacing={size.gap} alignment="top">
          {lower.map((lead) => tile(lead, size, dark))}
          {lower.length < columns ? filler("filler") : null}
        </HStack>
      </VStack>
    );
  };

  const overflow = (size: number, dark: boolean) =>
    hidden ? (
      <Text
        modifiers={[
          font({ size, weight: "bold", design: "rounded" }),
          foregroundStyle(tinted ? primary : dark ? "#e4ebf5" : "#2b3646"),
          padding({ horizontal: 6, vertical: 1.5 }),
          background(faint, shapes.capsule()),
          lineLimit(1),
          layoutPriority(2),
        ]}
      >
        {`+${hidden}`}
      </Text>
    ) : null;
  const headline = (size: number, dark: boolean) => (
    <Text
      modifiers={[
        font({ size, weight: "heavy", design: "rounded" }),
        foregroundStyle(attention.length || allDone ? headerInk(dark) : primary),
        lineLimit(1),
        minimumScaleFactor(0.75),
      ]}
    >
      {heading}
    </Text>
  );
  const tally = (size: number, dark: boolean) =>
    summary ? (
      <Text
        modifiers={[
          font({ size, weight: "semibold" }),
          foregroundStyle(attention.length ? headerInk(dark) : secondary),
          lineLimit(1),
          minimumScaleFactor(0.75),
          layoutPriority(1),
        ]}
      >
        {summary}
      </Text>
    ) : null;

  const compactTrailing = () => {
    const color = headerInk(true);
    const label = attention[0]
      ? attention.length === 1
        ? attention[0].status
        : String(attention.length)
      : stale
        ? ""
        : allDone
          ? anyFailed
            ? (text?.failed ?? english.failed)
            : ""
          : activeCount > 1
            ? String(activeCount)
            : "";
    const icon: SFName = attention[0]
      ? symbol(attention[0].phase)
      : stale
        ? "clock.fill"
        : allDone
          ? anyFailed
            ? "xmark.circle.fill"
            : "checkmark.circle.fill"
          : "bolt.circle.fill";
    return (
      <HStack
        spacing={3}
        modifiers={[accessibilityElement("ignore"), accessibilityLabel(spoken), ...rootLink]}
      >
        {glyph(
          icon,
          13,
          stale ? secondary : allDone || attention[0] ? color : ink("running", true),
        )}
        {label ? (
          <Text
            modifiers={[
              font({ size: 12, weight: "bold", design: "rounded" }),
              foregroundStyle(color),
              lineLimit(1),
              minimumScaleFactor(0.6),
            ]}
          >
            {label}
          </Text>
        ) : null}
      </HStack>
    );
  };
  const badgeFace = (size: number) =>
    hero ? face(hero, size, true, false) : glyph("flask.fill", size - 4, headerInk(true));

  return {
    banner: (
      <VStack
        alignment="leading"
        spacing={dense ? 5 : 9}
        modifiers={[
          padding({ horizontal: 14, vertical: dense ? 9 : 13 }),
          // A clear tint reveals iOS 26's glass material; older hosts get the roster's lab wash.
          activityBackgroundTint(
            environment.isLiquidGlassAvailable ? "clear" : lockDark ? "#142630" : "#eaf8f3",
          ),
          ...rootLink,
        ]}
      >
        <HStack
          spacing={5}
          alignment="center"
          modifiers={[accessibilityElement("ignore"), accessibilityLabel(spoken)]}
        >
          {glyph(headerSymbol, dense ? 12 : 13, headerInk(lockDark))}
          {headline(dense ? 13 : 14, lockDark)}
          <Spacer minLength={6} />
          {tally(dense ? 11.5 : 12.5, lockDark)}
          {overflow(dense ? 10.5 : 11, lockDark)}
        </HStack>
        {roster(false)}
      </VStack>
    ),
    bannerSmall: (
      <VStack alignment="leading" spacing={5} modifiers={[padding({ all: 10 }), ...rootLink]}>
        <HStack
          spacing={4}
          alignment="center"
          modifiers={[accessibilityElement("ignore"), accessibilityLabel(spoken)]}
        >
          {glyph(headerSymbol, 11, headerInk(lockDark))}
          {summary ? tally(12, lockDark) : headline(12, lockDark)}
          <Spacer minLength={4} />
          {shown.length > 1 ? (
            <Text
              modifiers={[
                font({ size: 10.5, weight: "bold", design: "rounded" }),
                foregroundStyle(secondary),
                lineLimit(1),
              ]}
            >
              {`+${activeCount + leads.length - inFlightCount - 1}`}
            </Text>
          ) : null}
        </HStack>
        {hero ? (
          <HStack
            spacing={7}
            alignment="center"
            modifiers={[accessibilityElement("ignore"), describe(hero)]}
          >
            {face(hero, 26, lockDark, true)}
            <VStack alignment="leading" spacing={0}>
              {name(hero, 13, 1)}
              {status(hero, 11, lockDark)}
            </VStack>
            <Spacer minLength={0} />
          </HStack>
        ) : (
          <Text modifiers={[font({ size: 12 }), foregroundStyle(secondary), lineLimit(2)]}>
            {empty}
          </Text>
        )}
      </VStack>
    ),
    compactLeading: <HStack modifiers={[accessibilityHidden()]}>{badgeFace(22)}</HStack>,
    compactTrailing: compactTrailing(),
    minimal: (
      <HStack modifiers={[accessibilityElement("ignore"), accessibilityLabel(spoken), ...rootLink]}>
        {badgeFace(20)}
      </HStack>
    ),
    expandedLeading: (
      <HStack
        spacing={5}
        alignment="center"
        modifiers={[padding({ leading: 6, top: 4 }), accessibilityElement("combine")]}
      >
        {glyph(headerSymbol, 13, headerInk(true))}
        {headline(13.5, true)}
      </HStack>
    ),
    expandedCenter: null,
    expandedTrailing: (
      <HStack
        spacing={5}
        alignment="center"
        modifiers={[padding({ trailing: 6, top: 4 }), accessibilityElement("combine")]}
      >
        {tally(12, true)}
        {overflow(10.5, true)}
      </HStack>
    ),
    expandedBottom: (
      <VStack
        alignment="leading"
        spacing={0}
        modifiers={[padding({ horizontal: 6, top: 2, bottom: 2 }), ...rootLink]}
      >
        {roster(true)}
      </VStack>
    ),
  };
}

export default createLiveActivity<AgentActivityProps>("AgentActivity", AgentActivity);
