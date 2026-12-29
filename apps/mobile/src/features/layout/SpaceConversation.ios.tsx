import { useAtomValue } from "@effect/atom-react";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import * as Atom from "effect/reactivity/Atom";
import * as Haptics from "expo-haptics";
import { useGT, useMessages } from "gt-react-native";
import { use, useState, type ReactNode } from "react";
import { Pressable, StyleSheet, View, useWindowDimensions } from "react-native";
import { useKeyboardState } from "react-native-keyboard-controller";
import Animated, {
  Easing,
  FadeIn,
  FadeInRight,
  FadeOut,
  FadeOutRight,
  LinearTransition,
  ReduceMotion,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useDeviceType, useNativeLayoutMetrics } from "../../native/native-layout-metrics";
import { NativeWorkspaceTabActivityContext } from "../../native/v5-workspace-context";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import {
  AppearanceSurface,
  useAppearancePreferences,
} from "../settings/appearance/AppearancePreferencesProvider";
import { WORKSPACE_TAB_LABELS } from "./workspace/navigation-tabs";
import {
  WorkspaceContentWidthContext,
  WorkspaceSettledContentWidthContext,
} from "./workspace-content-width";
import { draftCommandMetadata } from "../../lib/commandMetadata";
import { workPageEnabledAtom } from "../../state/preferences";
import { OpeningPage } from "../work/OpeningPage";
import { shownWork, type WorkResult } from "../work/thread-work";
import { pickResult, pickWork, useThreadWork, useWorkPick } from "../work/thread-work-state";
import { WorkPage } from "../work/WorkPage";
import { WorkPageContext } from "../work/work-page-context";
import { workPageColors } from "../work/work-page-colors";
import { SpaceConversationContext, SpaceRailBackContext } from "./space-conversation";

const noDraft = Atom.make(null);
const stepAside = LinearTransition.duration(540)
  .easing(Easing.bezier(0.42, 0, 0.58, 1))
  .reduceMotion(ReduceMotion.System);
const fade = FadeIn.delay(742).duration(160).reduceMotion(ReduceMotion.System);
const cream = "#fff0ce";
const GUTTER = 8;
/** From the spine to the scientist's middle, so an arm held out ends short of the hinge. */
const SPINE_REACH = 50;

function threadRefOf(agent: { readonly key: string; readonly threadId: string }): ScopedThreadRef {
  return {
    environmentId: EnvironmentId.make(agent.key.slice(0, -agent.threadId.length - 1)),
    threadId: ThreadId.make(agent.threadId),
  };
}
const cocoa = "#58351e";

function ConversationSurface({ children }: { readonly children: ReactNode }) {
  const { themeAppearance } = useAppearancePreferences();
  const dark = themeAppearance === "dark";
  return (
    <AppearanceSurface
      colors={{
        "--color-screen": dark ? "#39291f" : cream,
        "--color-thread-canvas": dark ? "#39291f" : cream,
        "--color-header": dark ? "#39291f" : cream,
        "--color-md-body": dark ? "#fff2de" : cocoa,
        "--color-md-strong": dark ? "#fff2de" : cocoa,
        "--color-user-bubble": dark ? "#62432d" : "#f5d190",
        "--color-user-bubble-foreground": dark ? "#fff2de" : cocoa,
      }}
    >
      {children}
    </AppearanceSurface>
  );
}

export function StandaloneScene() {
  const { SpaceScreen } = require("../space/SpaceScreen") as typeof import("../space/SpaceScreen");
  return (
    <Animated.View
      pointerEvents="none"
      accessibilityElementsHidden
      style={StyleSheet.absoluteFill}
      exiting={FadeOut.duration(300).reduceMotion(ReduceMotion.System)}
    >
      <SpaceScreen shown header={null} />
    </Animated.View>
  );
}

export function SpaceConversation({
  children,
  agent,
  fromChats,
  thread,
  withScreen,
  visible,
  onBack,
}: {
  readonly children: ReactNode;
  readonly agent: { readonly key: string; readonly threadId: string | null } | null;
  readonly fromChats: boolean;
  readonly visible: boolean;
  readonly thread: ReactNode;
  /** Gives content beside the thread the thread's own route and navigation. */
  readonly withScreen: (content: ReactNode) => ReactNode;
  readonly onBack: () => void;
}) {
  const draft = useAtomValue(agent?.threadId === null ? draftCommandMetadata(agent.key) : noDraft);
  const window = useWindowDimensions();
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const { width, height } = size ?? window;
  const m = useMessages();
  const activity = use(NativeWorkspaceTabActivityContext);
  const rail = activity?.railCompose != null;
  const sceneBack = use(SpaceRailBackContext)?.back;
  const gt = useGT();
  const label = fromChats ? m(WORKSPACE_TAB_LABELS.threads) : gt`Back`;
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardState((state) => state.height);
  const usable = Math.max(1, width - insets.left - insets.right);
  const wide = usable >= 620 || (usable >= 520 && height < 500);
  const metrics = useNativeLayoutMetrics();
  const unfolded = useDeviceType() === "duo-unfolded" && width > height && usable >= 620;
  const showsWork = useAtomValue(workPageEnabledAtom) && unfolded;
  const threadRef =
    showsWork && agent?.threadId ? threadRefOf({ key: agent.key, threadId: agent.threadId }) : null;
  const work = useThreadWork(threadRef);
  const pick = useWorkPick(threadRef && agent ? agent.key : null);
  const shown = work && shownWork(work, pick);
  // Unfolded with something to show, the chat keeps the left page and the work takes the right.
  const book = shown !== null;
  const division = metrics?.reservedRegions.find(
    (region) => region.kind === "division" && region.height >= height / 2,
  );
  const spine = division
    ? { left: division.x, right: division.x + division.width }
    : { left: width / 2, right: width / 2 };
  const [panelKey, setPanelKey] = useState<string | null>(null);
  const strips = wide && !book;
  const inset = book ? GUTTER : wide ? 14 : 5;
  const top = Math.max(8, insets.top);
  const lane = Math.round(Math.min(usable * 0.21, 270));
  const strip = Math.round(Math.min(120, Math.max(84, height * (book ? 0.16 : 0.14))));
  const stageWidth = draft && wide ? Math.min(Math.round(usable * 0.38), usable - 398) : lane;
  const left = insets.left + (strips ? stageWidth : inset);
  const right = book ? width - spine.left + GUTTER : inset + insets.right;
  // Let the team start running before the bubble follows, clearing its tail and shadow.
  const offscreen = { opacity: 0.88, translateX: width - left + 32 };
  const enter = FadeInRight.withInitialValues(offscreen)
    .delay(545)
    .duration(415)
    .easing(Easing.bezier(0.56, 0, 0.34, 1))
    .reduceMotion(ReduceMotion.System);
  const leave = FadeOutRight.withTargetValues(offscreen)
    .duration(415)
    .easing(Easing.bezier(0.66, 0, 0.44, 1))
    .reduceMotion(ReduceMotion.System);
  const panelTop = strips ? top : top + strip;
  const radius = strips ? 40 : 26;
  const available = Math.max(112, height - keyboard);
  const laneTop = top + (rail ? 0 : 56);
  const actorWidth = Math.round(Math.min(strip, usable * 0.24));
  const actorLeft = draft
    ? Math.round(usable * 0.6 - actorWidth / 2)
    : book
      ? Math.round(spine.left - insets.left - SPINE_REACH - actorWidth / 2)
      : Math.round(usable * (rail ? 0.16 : 0.32)) + 12;
  const stageHeight = Math.max(56, available - laneTop);
  const layout = strips
    ? {
        x: insets.left + stageWidth - lane,
        y: laneTop,
        width: lane,
        height: draft ? Math.min(stageHeight, Math.max(lane, stageHeight * 0.8)) : stageHeight,
      }
    : {
        x: insets.left + actorLeft,
        y: top,
        width: actorWidth,
        height: strip,
        ...(shown && {
          present: [work?.arrival, shown.pick?.request ?? 0].join("|"),
        }),
      };
  const threadId = agent?.threadId ?? draft?.threadId;
  const focus =
    agent && threadId
      ? {
          key: draft ? "draft:" + threadId : agent.key,
          threadId,
          layout: draft ? { ...layout, hiring: draft.threadId } : layout,
          visible,
          sideWidth: strips
            ? 0
            : book
              ? Math.max(0, actorLeft - GUTTER - 6)
              : Math.max(0, usable - actorLeft - actorWidth - 10),
          calloutBefore: book,
          keyboardInset: Math.max(0, keyboard - inset),
        }
      : null;
  const dark = useAppearancePreferences().themeAppearance === "dark";
  const bubble = {
    backgroundColor: dark ? "#39291f" : cream,
    borderColor: dark ? "#bc8d62" : "#fff9e8",
    borderWidth: 2,
  };
  const backColor = dark ? "#fff2de" : cocoa;
  const paper = workPageColors(dark);
  const workPage =
    threadRef && book && agent
      ? {
          openResult: (result: WorkResult) => {
            void Haptics.selectionAsync();
            pickResult(threadRef, agent.key, result);
          },
        }
      : null;
  return (
    <View
      style={styles.root}
      onLayout={({ nativeEvent: { layout: next } }) => {
        if (
          next.width > 0 &&
          next.height > 0 &&
          (next.width !== size?.width || next.height !== size.height)
        )
          setSize({ width: next.width, height: next.height });
      }}
    >
      <NativeWorkspaceTabActivityContext
        value={
          activity && rail && focus
            ? {
                ...activity,
                railCompose: null,
                conversationRole: "backdrop",
                ...(focus.visible ? { railBack: { label, onPress: onBack } } : {}),
              }
            : activity && sceneBack
              ? { ...activity, railCompose: null, railBack: sceneBack }
              : activity
        }
      >
        <SpaceConversationContext value={fromChats ? focus : null}>
          {/* Focus toggles props that unflatten this view. Flattening on close would reparent the
              list's native stack and WebView above the exiting panel, hiding its slide-out. */}
          <View
            collapsable={false}
            style={styles.root}
            // The rail's bar belongs to this stack, so there the column content goes inert instead.
            accessibilityElementsHidden={!!focus && !rail}
            pointerEvents={focus && !rail ? "none" : "auto"}
          >
            {children}
          </View>
        </SpaceConversationContext>
      </NativeWorkspaceTabActivityContext>
      <SpaceConversationContext value={focus}>
        {focus ? (
          <>
            {!fromChats && <StandaloneScene />}
            {visible && (
              <Pressable
                accessible={false}
                style={[
                  StyleSheet.absoluteFill,
                  rail && { left: insets.left, right: insets.right },
                ]}
                onPress={onBack}
              />
            )}
            {!rail && (
              <Animated.View
                exiting={FadeOut.duration(130).reduceMotion(ReduceMotion.System)}
                entering={fade}
                style={{
                  position: "absolute",
                  top: top + 10,
                  left: insets.left + 12,
                  maxWidth: wide ? lane - 16 : actorLeft - 12,
                }}
              >
                <Pressable
                  onPress={onBack}
                  accessibilityRole="button"
                  accessibilityLabel={label}
                  hitSlop={6}
                  style={({ pressed }) => [
                    styles.back,
                    dark && { backgroundColor: "#513c2e" },
                    pressed && { opacity: 0.72 },
                  ]}
                >
                  <SymbolView name="chevron.left" weight="bold" tintColor={backColor} size={15} />
                  <AppText numberOfLines={1} style={[styles.label, { color: backColor }]}>
                    {label}
                  </AppText>
                </Pressable>
              </Animated.View>
            )}
            <Animated.View
              layout={stepAside}
              entering={enter}
              exiting={leave}
              onLayout={() => setPanelKey(agent?.key ?? null)}
              style={[
                styles.panel,
                bubble,
                dark && {
                  boxShadow: "0 4px 0 #271a11, 0 12px 28px #130e0b55",
                },
                {
                  left,
                  right,
                  top: panelTop,
                  bottom: inset,
                  borderRadius: radius,
                },
                book && styles.leftPage,
              ]}
            >
              <Animated.View
                layout={stepAside}
                pointerEvents="none"
                style={[
                  styles.tail,
                  bubble,
                  strips
                    ? {
                        left: -12,
                        top: Math.max(10, layout.y + layout.height * 0.76 - lane * 0.36 - panelTop),
                      }
                    : { top: -10, left: actorLeft + actorWidth / 2 - inset - 16 },
                ]}
              />
              <View
                style={{
                  flex: 1,
                  backgroundColor: bubble.backgroundColor,
                  borderRadius: radius - bubble.borderWidth,
                  borderCurve: "continuous",
                  overflow: "hidden",
                  ...(book && {
                    borderBottomRightRadius: styles.leftPage.borderBottomRightRadius - 2,
                    borderTopRightRadius: styles.leftPage.borderTopRightRadius - 2,
                  }),
                }}
              >
                <WorkspaceContentWidthContext value={null}>
                  <WorkspaceSettledContentWidthContext
                    value={Math.max(1, width - left - right - 4)}
                  >
                    <NativeWorkspaceTabActivityContext
                      value={activity && { ...activity, conversationRole: "panel" }}
                    >
                      <WorkPageContext value={workPage}>
                        <ConversationSurface>{thread}</ConversationSurface>
                      </WorkPageContext>
                    </NativeWorkspaceTabActivityContext>
                  </WorkspaceSettledContentWidthContext>
                </WorkspaceContentWidthContext>
              </View>
            </Animated.View>
            {threadRef && agent && work && shown ? (
              <Animated.View
                key={agent.key}
                exiting={leave}
                // Takes taps while the page opens, which would otherwise land on Back behind it.
                pointerEvents="auto"
                style={{
                  position: "absolute",
                  left: spine.right + GUTTER,
                  right: insets.right + GUTTER,
                  top,
                  bottom: inset,
                }}
              >
                <OpeningPage chatSettled={panelKey === agent.key} colors={paper} dark={dark}>
                  {(onReady) =>
                    withScreen(
                      <WorkPage
                        threadRef={threadRef}
                        work={work}
                        kind={shown.kind}
                        pick={shown.pick}
                        width={Math.max(1, width - spine.right - insets.right - GUTTER * 2 - 4)}
                        colors={paper}
                        onReady={onReady}
                        onSelect={(kind) => pickWork(agent.key, { kind, arrival: work.arrival })}
                      />,
                    )
                  }
                </OpeningPage>
              </Animated.View>
            ) : null}
          </>
        ) : null}
      </SpaceConversationContext>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  panel: {
    position: "absolute",
    borderCurve: "continuous",
    boxShadow: "0 4px 0 #d79b53, 0 12px 28px #90551938",
  },
  leftPage: {
    borderBottomRightRadius: 16,
    borderTopRightRadius: 16,
  },
  tail: {
    position: "absolute",
    height: 28,
    width: 28,
    borderRadius: 6,
    transform: [{ rotate: "45deg" }],
  },
  back: {
    flexDirection: "row",
    gap: 6,
    minHeight: 44,
    alignItems: "center",
    paddingHorizontal: 14,
    borderRadius: 24,
    backgroundColor: "#fffdf5",
    boxShadow: "0 4px 12px #92591524",
  },
  label: { flexShrink: 1, fontWeight: "600" },
});
