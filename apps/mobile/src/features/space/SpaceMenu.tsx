import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  threadTitleActions,
  threadTitleDeadline,
  threadTitleSnoozes,
} from "@t3tools/client-runtime/state/thread-list";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";
import Animated, {
  FadeIn,
  FadeInLeft,
  FadeInRight,
  FadeOut,
  LayoutAnimationConfig,
  LinearTransition,
  ReduceMotion,
  ZoomIn,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useControlTheme } from "../../components/ui/useControlTheme";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { type AppSymbolName, SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { GlassBackdrop } from "../../components/ui/GlassBackdrop";
import { useContentTopInset } from "../../components/ui/useBarInset";
import { useNowAfter } from "../../lib/clock";
import { useEnvironmentServerConfig, useQuietThreadShell } from "../../state/entities";
import { useEnvironmentScopeDenied } from "../../state/session";
import { threadRowPermissionsAtom } from "../../state/thread-row-permissions-atom";
import { useWorkspaceTabControls } from "../layout/workspace/WorkspaceTabsContext";
import { useThreadListActions } from "../home/useThreadListActions";
import { CustomSnoozeSheet } from "../threads/CustomSnoozeSheet";
import { useThreadListNow } from "../threads/use-thread-list-now";

import { teams } from "@t3tools/space/teams";
import { SpaceMoreMenu } from "./SpaceMoreMenu";

const pop = ZoomIn.withInitialValues({ transform: [{ scale: 0.68 }] })
  .springify()
  .stiffness(390)
  .damping(26)
  .mass(0.8)
  .reduceMotion(ReduceMotion.System);
const resize = LinearTransition.duration(180).reduceMotion(ReduceMotion.System);
const push = FadeInRight.withInitialValues({ transform: [{ translateX: 76 }] })
  .duration(190)
  .reduceMotion(ReduceMotion.System);
const back = FadeInLeft.duration(170).reduceMotion(ReduceMotion.System);
const fadeIn = FadeIn.duration(140).reduceMotion(ReduceMotion.System);
const fadeOut = FadeOut.duration(110).reduceMotion(ReduceMotion.System);

type MenuRow = {
  readonly id: string;
  readonly title: string;
  readonly subtitle?: string;
  readonly icon: AppSymbolName;
  readonly onPress: () => void;
};

function centeredAt(center: number, size: number, available: number) {
  return Math.max(12, Math.min(center - size / 2, available - size - 12));
}

export function SpaceMenu(props: {
  readonly thread: EnvironmentThreadShell;
  readonly tint: number;
  readonly anchor: { readonly x: number; readonly y: number };
  readonly onOpen: () => void;
  readonly onClose: () => void;
  readonly onDeparture: (action: "settle" | "snooze") => void;
}) {
  const gt = useGT();
  const { colors, colorScheme } = useControlTheme();
  const dark = colorScheme === "dark";
  const ink = colors["--color-foreground"];
  const muted = colors["--color-foreground-muted"];
  const ruleColor = { backgroundColor: colors["--color-border"] };
  const pressedStyle = { backgroundColor: dark ? "#ffffff14" : "rgba(36,55,92,0.08)" };
  const m = useMessages();
  const [bounds, setBounds] = useState({ width: 0, height: 0 });
  const [page, setPage] = useState<"main" | "snooze" | "custom">("main");
  const [pending, setPending] = useState<{ id: string; thread: EnvironmentThreadShell } | null>(
    null,
  );
  const { environmentId, id } = props.thread;
  const live = useQuietThreadShell(scopeThreadRef(environmentId, id));
  const thread = pending?.thread ?? live ?? props.thread;
  const team = teams[props.tint] ?? teams[0]!;
  const title = thread.title.trim() || gt`Untitled thread`;
  const config = useEnvironmentServerConfig(environmentId);
  const denied = useEnvironmentScopeDenied(environmentId, AuthOrchestrationOperateScope);
  const permissions = useAtomValue(threadRowPermissionsAtom, (rows) => rows.get(environmentId));
  const triage = useThreadListActions();
  const listNow = useThreadListNow([thread]);
  const gateNow = useNowAfter(threadTitleDeadline(thread));
  const now = new Date(Math.max(Date.parse(listNow), gateNow));
  const actions = !denied && config ? threadTitleActions(thread, now.toISOString()) : null;
  const snoozing = page !== "main" && !!actions?.snooze;
  const more = !snoozing && live && !denied && permissions?.canOperateThread ? permissions : null;
  const moreLabel = gt({ context: "menu that holds more thread actions" })`More`;
  if (!snoozing && page !== "main") setPage("main");

  const submit = async (choice: "settle" | { id: string; until: string }) => {
    if (pending) return;
    setPending({ id: choice === "settle" ? choice : choice.id, thread });
    const success =
      choice === "settle"
        ? await triage.settleThread(thread)
        : await triage.snoozeThread(thread, choice.until);
    if (success) props.onDeparture(choice === "settle" ? "settle" : "snooze");
    else setPending(null);
  };

  const rows: MenuRow[] = [];
  if (snoozing && config) {
    for (const choice of threadTitleSnoozes(now, config.settings.snoozePresets, m)) {
      rows.push({
        id: choice.id,
        title: choice.title,
        subtitle: choice.subtitle,
        icon:
          choice.id === "indefinite" ? "moon" : choice.id.startsWith("at:") ? "sun.max" : "clock",
        onPress: () => {
          const until = choice.pick();
          if (until) void submit({ id: choice.id, until });
          else
            Dialog.alert(
              gt`Could not snooze thread`,
              gt`That snooze time has passed. Choose another time.`,
            );
        },
      });
    }
    rows.push({
      id: "custom",
      title: gt({ context: "custom snooze time" })`Custom…`,
      icon: "calendar.badge.clock",
      onPress: () => setPage("custom"),
    });
  } else {
    rows.push({ id: "open", title: gt`Open thread`, icon: "bubble.left", onPress: props.onOpen });
    if (actions?.snooze) {
      rows.push({
        id: "snooze",
        title: gt({ context: "verb, thread action" })`Snooze`,
        icon: "clock",
        onPress: () => setPage("snooze"),
      });
    }
    if (actions?.primary === "settleThread") {
      rows.push({
        id: "settle",
        title: gt({ context: "verb, thread action" })`Settle`,
        icon: "checkmark.circle",
        onPress: () => void submit("settle"),
      });
    }
  }

  const top = useContentTopInset();
  const bottom = useWorkspaceTabControls()?.bottomClearance ?? 0;
  const { left, right } = useSafeAreaInsets();
  const availableWidth = bounds.width - left - right;
  const availableHeight = bounds.height - top - bottom;
  const { fontScale } = useWindowDimensions();
  const scale = Math.max(1, fontScale);
  const width = Math.min(244 * scale, availableWidth - 24);
  const stackTime = width < 230 * scale;
  const rowHeight = Math.max(49, Math.ceil(40 * scale));
  const headerHeight = rowHeight + 5;
  const height = Math.min(
    headerHeight + rowHeight * (rows.length + (more ? 1 : 0)) + 12,
    availableHeight - 24,
  );
  const goBack = () => setPage("main");
  return (
    <Animated.View
      accessibilityViewIsModal
      onAccessibilityEscape={pending ? undefined : snoozing ? goBack : props.onClose}
      entering={fadeIn}
      exiting={fadeOut}
      style={styles.overlay}
      onLayout={({ nativeEvent }) => setBounds(nativeEvent.layout)}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`Close`}
        style={StyleSheet.absoluteFill}
        disabled={!!pending}
        onPress={props.onClose}
      />
      {width > 0 && height > 0 ? (
        <Animated.View
          entering={pop}
          layout={resize}
          style={[
            styles.menu,
            dark && { borderColor: "#ffffff22" },
            {
              width,
              height,
              left: left + centeredAt(props.anchor.x - left, width, availableWidth),
              top: top + centeredAt(props.anchor.y - top, height, availableHeight),
            },
          ]}
        >
          <GlassBackdrop />
          <LayoutAnimationConfig skipEntering>
            <Animated.View
              key={snoozing ? "snooze" : "main"}
              entering={snoozing ? push : back}
              style={styles.content}
            >
              {snoozing ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${gt`Back`}, ${gt`Snooze until`}`}
                  disabled={!!pending}
                  onPress={goBack}
                  style={({ pressed }) => [
                    styles.row,
                    { height: headerHeight },
                    pressed && pressedStyle,
                  ]}
                >
                  <SymbolView name="chevron.left" size={16} weight="bold" tintColor={ink} />
                  <AppText
                    className="font-t3-bold"
                    style={[styles.heading, { color: ink }]}
                    numberOfLines={1}
                  >{gt`Snooze until`}</AppText>
                </Pressable>
              ) : (
                <View
                  accessible
                  accessibilityRole="header"
                  accessibilityLabel={title}
                  style={[styles.header, { height: headerHeight }]}
                >
                  <View style={[styles.badge, { backgroundColor: team.mid }]}>
                    <SymbolView name="robot" size={20} tintColor="white" />
                  </View>
                  <AppText
                    className="font-t3-bold"
                    style={[styles.heading, { color: ink }]}
                    numberOfLines={2}
                  >
                    {title}
                  </AppText>
                </View>
              )}
              <View style={[styles.rule, ruleColor]} />
              <ScrollView
                contentInsetAdjustmentBehavior="never"
                alwaysBounceVertical={false}
                contentContainerStyle={styles.list}
              >
                {rows.map((row, index) => {
                  const color = row.id === "settle" ? (dark ? "#69dfbf" : "#00866E") : ink;
                  const busy = pending?.id === row.id;
                  return (
                    <Pressable
                      key={row.id}
                      accessibilityRole="button"
                      accessibilityLabel={
                        row.subtitle ? `${row.title}, ${row.subtitle}` : row.title
                      }
                      accessibilityState={{ busy, disabled: !!pending }}
                      disabled={!!pending}
                      onPress={row.onPress}
                      style={({ pressed }) => [
                        styles.row,
                        { minHeight: rowHeight },
                        pressed && pressedStyle,
                      ]}
                    >
                      {index > 0 ? <View style={[styles.rule, styles.inset, ruleColor]} /> : null}
                      {busy ? (
                        <AppActivityIndicator color={color} />
                      ) : (
                        <SymbolView name={row.icon} size={20} weight="medium" tintColor={color} />
                      )}
                      <View style={stackTime ? styles.stacked : styles.inline}>
                        <AppText className="font-t3-semibold" style={[styles.label, { color }]}>
                          {row.title}
                        </AppText>
                        {row.subtitle ? (
                          <AppText style={[styles.time, { color: muted }]}>{row.subtitle}</AppText>
                        ) : null}
                      </View>
                      {row.id === "snooze" ? (
                        <SymbolView
                          name="chevron.right"
                          size={13}
                          weight="semibold"
                          tintColor={muted}
                        />
                      ) : null}
                    </Pressable>
                  );
                })}
                {more ? (
                  <View pointerEvents={pending ? "none" : "auto"}>
                    <SpaceMoreMenu
                      thread={thread}
                      permissions={more}
                      actions={triage}
                      now={listNow}
                      label={moreLabel}
                      onClose={props.onClose}
                    >
                      <View style={[styles.row, { minHeight: rowHeight }]}>
                        <View style={[styles.rule, styles.inset, ruleColor]} />
                        <SymbolView
                          name="ellipsis.circle"
                          size={20}
                          weight="medium"
                          tintColor={ink}
                        />
                        <AppText
                          className="font-t3-semibold"
                          style={[styles.label, { color: ink, flex: 1 }]}
                        >
                          {moreLabel}
                        </AppText>
                        <SymbolView
                          name="chevron.right"
                          size={13}
                          weight="semibold"
                          tintColor={muted}
                        />
                      </View>
                    </SpaceMoreMenu>
                  </View>
                ) : null}
              </ScrollView>
            </Animated.View>
          </LayoutAnimationConfig>
          {page === "custom" ? (
            <View style={styles.picker}>
              <CustomSnoozeSheet
                onClose={() => setPage("snooze")}
                onSnooze={(until) => void submit({ id: "custom", until })}
              />
            </View>
          ) : null}
        </Animated.View>
      ) : null}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  overlay: { ...StyleSheet.absoluteFill, backgroundColor: "rgba(26,38,63,0.15)" },
  menu: {
    position: "absolute",
    borderRadius: 28,
    borderCurve: "continuous",
    borderWidth: 1.5,
    borderColor: "rgba(255,255,255,0.96)",
    overflow: "hidden",
    boxShadow: "0 8px 24px rgba(24,37,65,0.19)",
  },
  content: { flex: 1, paddingHorizontal: 8 },
  header: { flexDirection: "row", alignItems: "center", paddingHorizontal: 6, gap: 9 },
  badge: {
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: "center",
    justifyContent: "center",
  },
  heading: { flex: 1, fontSize: 15, letterSpacing: -0.3 },
  rule: { marginHorizontal: 6, height: StyleSheet.hairlineWidth },
  inset: { position: "absolute", left: 42, right: 6, top: 0 },
  list: { paddingTop: 2, paddingBottom: 6 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 13,
    paddingHorizontal: 14,
    borderRadius: 15,
  },
  inline: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 6,
  },
  stacked: { flex: 1, paddingVertical: 6 },
  label: { flexShrink: 1, fontSize: 16, letterSpacing: -0.35 },
  time: { fontSize: 12 },
  picker: { position: "absolute", bottom: 12, left: 0, right: 0, height: 1 },
});
