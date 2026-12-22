import { useAtomValue } from "@effect/atom-react";
import { voiceInputBlocksSubmission } from "@t3tools/client-runtime/voice-input";
import { useMessages } from "gt-react-native";
import {
  use,
  useEffect,
  useEffectEvent,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { StyleSheet, View } from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import { useKeyboardState } from "react-native-keyboard-controller";
import { useSharedValue, withSpring, withTiming } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import { useScreenReaderEnabled } from "../../lib/appState";
import { useNativeLayoutMetrics } from "../../native/native-layout-metrics";
import {
  NativeWorkspaceTabActivityContext,
  type WorkspaceBarAction,
} from "../../native/v5-workspace-context";
import { useAdaptiveWorkspaceLayout } from "../layout/adaptive-workspace-context";
import {
  SpaceHireContext,
  SpaceListContext,
  SpaceRailBackContext,
} from "../layout/space-conversation";
import { StandaloneScene } from "../layout/SpaceConversation.ios";
import { voiceInputAtom } from "../voice-input/VoiceInputProvider";
import { hireOfferedAtom } from "./hire-destinations";
import { AWAY, hireFocus, hireLayout, PROJECT_ROW } from "./hire-layout";
import { hireSession } from "./hire";
import { hireAtom } from "./hire-session";
import { HireStage } from "./HireStage";

const HOLD_MS = 300;
const SLOP = 6;
/** How far into the next row the thumb goes before it counts, so a wavering one stays put. */
const ROW_GRIP = 0.7;

/**
 * Chats, where holding the rail's own New chat button speaks a request to a scientist. The gesture
 * sits on the view around the native stack: a tap reaches the button untouched, and only a hold
 * takes the touch away from it. Without a rail, a voice or a project there is no gesture at all.
 */
export function HoldToHire(props: {
  /** Chats itself is showing, without a conversation open over it. */
  readonly shown: boolean;
  readonly children: ReactNode;
}) {
  const messages = useMessages();
  const metrics = useNativeLayoutMetrics();
  const activity = use(NativeWorkspaceTabActivityContext);
  const { selectDetail } = useAdaptiveWorkspaceLayout();
  const layout = props.shown && activity?.active !== false ? hireLayout(metrics) : null;
  // The front desk puts Back where New chat was, so there is nothing to hold.
  const [sceneBack, setSceneBack] = useState<WorkspaceBarAction | null>(null);
  const compose = sceneBack ? undefined : activity?.railCompose?.onPress;
  const hire = useAtomValue(hireAtom);
  const offered = useAtomValue(hireOfferedAtom);
  const { session } = useAtomValue(voiceInputAtom);
  const microphoneBusy = useSyncExternalStore(session.subscribe, () =>
    voiceInputBlocksSubmission(session.getSnapshot().state),
  );
  // The bar moves New chat along to make room for its Dismiss keyboard button.
  const keyboardVisible = useKeyboardState((keyboard) => keyboard.isVisible);
  // VoiceOver sends its own taps through, and holding would talk over it.
  const screenReader = useScreenReaderEnabled();
  const enabled =
    layout !== null &&
    compose !== undefined &&
    selectDetail !== undefined &&
    (hire !== null || (offered && !microphoneBusy && !keyboardVisible && !screenReader));

  const x = useSharedValue(0);
  const y = useSharedValue(0);
  const down = useSharedValue(0);
  const rows = useSharedValue(0);
  const away = useSharedValue(false);
  const side = layout?.side ?? 1;
  const begin = () => hireSession.begin(messages);
  const steer = (change: Parameters<typeof hireSession.steer>[0]) => hireSession.steer(change);
  const release = (interrupted: boolean) => {
    if (hireSession.release(interrupted) === "tap") compose?.();
  };
  const gesture = usePanGesture({
    enabled,
    activateAfterLongPress: HOLD_MS,
    maxPointers: 1,
    hitSlop: layout
      ? {
          left: SLOP - layout.button.x,
          top: SLOP - layout.button.y,
          width: layout.button.size + 2 * SLOP,
          height: layout.button.size + 2 * SLOP,
        }
      : undefined,
    onActivate: () => {
      x.set(0);
      y.set(0);
      rows.set(0);
      away.set(false);
      down.set(withSpring(1, { damping: 15, stiffness: 260 }));
      scheduleOnRN(begin);
    },
    onUpdate: (event) => {
      const inward = Math.max(0, -side * event.translationX);
      x.set(-side * inward);
      y.set(event.translationY);
      const nextAway = inward > (away.value ? AWAY.off : AWAY.on);
      const row = event.translationY / PROJECT_ROW;
      const nextRows =
        nextAway || Math.abs(row - rows.value) < ROW_GRIP ? rows.value : Math.round(row);
      if (nextAway === away.value && nextRows === rows.value) return;
      away.set(nextAway);
      rows.set(nextRows);
      scheduleOnRN(steer, { rows: nextRows, away: nextAway });
    },
    onDeactivate: (event) => {
      down.set(withTiming(0, { duration: 160 }));
      scheduleOnRN(release, event.canceled);
    },
  });

  const open = useEffectEvent((draftKey: string) =>
    selectDetail?.({ name: "Thread", params: { draft: { draftId: draftKey } } }),
  );
  const staged = layout !== null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the voice session outlives this screen; it needs to know whether Chats is there to open a draft over, and to stop listening when it is not
  useEffect(() => hireSession.connectStage(open, staged), [staged]);

  const labs = use(SpaceListContext)?.shown === true;
  const hiring =
    hire && layout && hire.phase !== "leaving"
      ? {
          key: hire.threadKey ?? `draft:${hire.metadata.threadId}`,
          threadId: hire.metadata.threadId,
          layout: hireFocus(hire, layout),
          visible: false,
          sideWidth: 0,
          calloutBefore: false,
          keyboardInset: 0,
        }
      : null;
  return (
    <GestureDetector gesture={gesture}>
      <View collapsable={false} style={styles.root}>
        <SpaceRailBackContext value={{ back: sceneBack, setBack: setSceneBack }}>
          <SpaceHireContext value={labs ? hiring : null}>{props.children}</SpaceHireContext>
        </SpaceRailBackContext>
        {hiring && !labs ? (
          <SpaceHireContext value={hiring}>
            <StandaloneScene />
          </SpaceHireContext>
        ) : null}
        {hire && layout ? <HireStage hire={hire} layout={layout} thumb={{ x, y, down }} /> : null}
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({ root: { flex: 1 } });
