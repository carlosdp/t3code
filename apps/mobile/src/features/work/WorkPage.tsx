import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { useState, type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import Animated, { ReduceMotion, useAnimatedStyle, withTiming } from "react-native-reanimated";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { AppearanceSurface } from "../settings/appearance/AppearancePreferencesProvider";
import type { ThreadWork, WorkKind, WorkPick, WorkResult } from "./thread-work";
import { useOpenWorkResult, workResultTitle } from "./useOpenWorkResult";
import { WorkCommandView, WorkPlanView } from "./WorkPlanView";
import { WorkResultView } from "./WorkResultView";
import type { WorkPageColors } from "./work-page-colors";

const settle = { duration: 220, reduceMotion: ReduceMotion.System };
const FOOTER_HEIGHT = 68;

/** Pages stay mounted once opened, so turning back never reloads a render or loses a scroll. */
function Leaf({
  shown,
  onLayout,
  children,
}: {
  readonly shown: boolean;
  readonly onLayout: (() => void) | undefined;
  readonly children: ReactNode;
}) {
  const style = useAnimatedStyle(() => ({ opacity: withTiming(shown ? 1 : 0, settle) }));
  return (
    <Animated.View
      style={[StyleSheet.absoluteFill, style]}
      pointerEvents={shown ? "auto" : "none"}
      accessibilityElementsHidden={!shown}
      onLayout={onLayout}
    >
      {children}
    </Animated.View>
  );
}

function useWorkLabels(): Readonly<Record<WorkKind, string>> {
  const gt = useGT();
  return {
    result: gt({ context: "page showing what an agent made" })`Result`,
    plan: gt({ context: "page showing an agent's plan" })`Plan`,
    command: gt({ context: "page showing the command an agent is running" })`Running`,
  };
}

function Switcher({
  kinds,
  selected,
  colors,
  onSelect,
}: {
  readonly kinds: readonly WorkKind[];
  readonly selected: WorkKind;
  readonly colors: WorkPageColors;
  readonly onSelect: (kind: WorkKind) => void;
}) {
  const labels = useWorkLabels();
  const [tabs, setTabs] = useState<Partial<Record<WorkKind, { x: number; width: number }>>>({});
  const tab = tabs[selected];
  const marker = useAnimatedStyle(() => ({
    width: withTiming(tab?.width ?? 0, settle),
    transform: [{ translateX: withTiming(tab?.x ?? 0, settle) }],
  }));
  return (
    <View accessibilityRole="tablist" style={[styles.switcher, { backgroundColor: colors.track }]}>
      {tab ? (
        <Animated.View
          pointerEvents="none"
          style={[styles.marker, { backgroundColor: colors.raised }, marker]}
        />
      ) : null}
      {kinds.map((kind) => (
        <Pressable
          key={kind}
          accessibilityRole="tab"
          accessibilityLabel={labels[kind]}
          accessibilityState={{ selected: kind === selected }}
          onPress={() => onSelect(kind)}
          onLayout={({ nativeEvent: { layout } }) =>
            setTabs((current) => ({ ...current, [kind]: { x: layout.x, width: layout.width } }))
          }
          style={({ pressed }) => [styles.tab, pressed && { opacity: 0.6 }]}
        >
          <AppText
            numberOfLines={1}
            maxFontSizeMultiplier={1.3}
            className={kind === selected ? "font-t3-bold" : "font-t3-medium"}
            style={{ fontSize: 15, color: kind === selected ? colors.ink : colors.quiet }}
          >
            {labels[kind]}
          </AppText>
        </Pressable>
      ))}
    </View>
  );
}

function OpenResult({
  threadRef,
  result,
  title,
  colors,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly result: WorkResult;
  readonly title: string;
  readonly colors: WorkPageColors;
}) {
  const gt = useGT();
  const open = useOpenWorkResult(threadRef);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt`Open ${{ title }}`}
      onPress={() => open(result)}
      style={({ pressed }) => [
        styles.open,
        { backgroundColor: colors.track },
        pressed && { opacity: 0.6 },
      ]}
    >
      <SymbolView
        name="arrow.up.left.and.arrow.down.right"
        size={15}
        weight="semibold"
        tintColor={colors.ink}
      />
    </Pressable>
  );
}

function Detail({
  threadRef,
  work,
  result,
  kind,
  colors,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly work: ThreadWork;
  readonly result: WorkResult | null;
  readonly kind: WorkKind;
  readonly colors: WorkPageColors;
}) {
  const gt = useGT();
  const { plan } = work;
  const title = kind === "result" && result ? workResultTitle(result) : null;
  if (result && title !== null)
    return <OpenResult threadRef={threadRef} result={result} title={title} colors={colors} />;
  if (kind === "plan" && plan?.kind === "steps") {
    const done = plan.steps.filter((step) => step.status === "completed").length;
    return (
      <AppText
        numberOfLines={1}
        maxFontSizeMultiplier={1.3}
        style={[styles.detail, { color: colors.quiet }]}
      >
        {gt`${{ done }} of ${{ total: plan.steps.length }} done`}
      </AppText>
    );
  }
  return null;
}

export function WorkPage({
  threadRef,
  work,
  kind,
  pick,
  width,
  colors,
  onReady,
  onSelect,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly work: ThreadWork;
  readonly kind: WorkKind;
  readonly pick: WorkPick | null;
  readonly width: number;
  readonly colors: WorkPageColors;
  readonly onReady: () => void;
  readonly onSelect: (kind: WorkKind) => void;
}) {
  const labels = useWorkLabels();
  const result = pick?.result ?? work.result;
  const [opened, setOpened] = useState<readonly WorkKind[]>([kind]);
  if (!opened.includes(kind)) setOpened([...opened, kind]);
  const mounted = work.kinds.filter(
    (candidate) => candidate === kind || opened.includes(candidate),
  );
  const single = work.kinds.length === 1;
  return (
    <AppearanceSurface
      colors={{
        "--color-screen": colors.page,
        "--color-sheet": colors.page,
        "--color-foreground": colors.ink,
        "--color-md-body": colors.ink,
        "--color-md-strong": colors.ink,
      }}
    >
      <View style={{ flex: 1 }}>
        {mounted.map((leaf) => (
          <Leaf key={leaf} shown={leaf === kind} onLayout={leaf === "result" ? undefined : onReady}>
            {leaf === "result" && result ? (
              <WorkResultView
                threadRef={threadRef}
                result={result}
                width={width}
                colors={colors}
                onReady={onReady}
              />
            ) : leaf === "plan" && work.plan ? (
              <WorkPlanView plan={work.plan} colors={colors} />
            ) : leaf === "command" && work.command ? (
              <WorkCommandView command={work.command} colors={colors} />
            ) : null}
          </Leaf>
        ))}
      </View>
      <View style={styles.footer}>
        <View style={styles.lead}>
          {single ? (
            <AppText
              numberOfLines={1}
              maxFontSizeMultiplier={1.3}
              className="font-t3-bold"
              style={{ fontSize: 15, color: colors.ink }}
            >
              {labels[kind]}
            </AppText>
          ) : null}
          <Detail threadRef={threadRef} work={work} result={result} kind={kind} colors={colors} />
        </View>
        {single ? null : (
          <Switcher
            kinds={work.kinds}
            selected={kind}
            colors={colors}
            onSelect={(next) => {
              if (next === kind) return;
              void Haptics.selectionAsync();
              onSelect(next);
            }}
          />
        )}
      </View>
    </AppearanceSurface>
  );
}

const styles = StyleSheet.create({
  footer: {
    height: FOOTER_HEIGHT,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingLeft: 16,
    paddingRight: 8,
  },
  lead: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 10 },
  detail: { fontSize: 15, fontVariant: ["tabular-nums"] },
  open: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
  },
  switcher: { flexDirection: "row", borderRadius: 26, padding: 4 },
  tab: {
    minWidth: 64,
    height: 44,
    paddingHorizontal: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  marker: {
    position: "absolute",
    left: 0,
    top: 4,
    height: 44,
    borderRadius: 22,
    boxShadow: "0 1px 3px #59381e26",
  },
});
