import { deadlineAfter } from "@t3tools/client-runtime/clock";
import { useState, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import Animated, {
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useDerivedValue,
  withTiming,
} from "react-native-reanimated";

import { useDeadlinePassed } from "../../lib/clock";
import type { WorkPageColors } from "./work-page-colors";

/** The chat slides into its half first. It has less far to go when it is already open. */
const CHAT_ENTERS_MS = 760;
const CHAT_STEPS_ASIDE_MS = 260;
/** A page that takes longer to load opens and finishes in view. */
const LONGEST_LOAD_MS = 1800;

const swing = {
  duration: 640,
  easing: Easing.bezier(0.3, 0.5, 0.2, 1),
  reduceMotion: ReduceMotion.System,
};

/**
 * The right page swings out flat from the spine, as the phone itself just did, once there is
 * something on it.
 */
export function OpeningPage({
  chatSettled,
  colors,
  dark,
  children,
}: {
  readonly chatSettled: boolean;
  readonly colors: WorkPageColors;
  readonly dark: boolean;
  readonly children: (onReady: () => void) => ReactNode;
}) {
  const [ready, setReady] = useState(false);
  // Counting from the first layout keeps a slow one from eating the swing.
  const [opensAt, setOpensAt] = useState<number | null>(null);
  const cleared = useDeadlinePassed(opensAt);
  const overdue = useDeadlinePassed(opensAt === null ? null : opensAt + LONGEST_LOAD_MS);
  const shown = overdue || (cleared && ready);
  const open = useDerivedValue(() => withTiming(shown ? 1 : 0, swing));
  const page = useAnimatedStyle(() => ({
    opacity: Math.min(1, open.get() * 4),
    transform: [{ perspective: 1500 }, { rotateY: `${62 * (1 - open.get())}deg` }],
  }));
  return (
    <Animated.View
      accessibilityElementsHidden={!shown}
      pointerEvents={shown ? "auto" : "none"}
      onLayout={() =>
        setOpensAt(
          (current) => current ?? deadlineAfter(chatSettled ? CHAT_STEPS_ASIDE_MS : CHAT_ENTERS_MS),
        )
      }
      style={[
        styles.page,
        { backgroundColor: colors.page, borderColor: colors.edge },
        dark && { boxShadow: "0 4px 0 #171009, 0 12px 28px #130e0b55" },
        page,
      ]}
    >
      <View style={styles.leaf}>{children(() => setReady(true))}</View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  page: {
    flex: 1,
    borderWidth: 2,
    borderRadius: 34,
    borderTopLeftRadius: 16,
    borderBottomLeftRadius: 16,
    borderCurve: "continuous",
    transformOrigin: "left",
    boxShadow: "0 4px 0 #e4bd7f, 0 12px 28px #90551938",
  },
  leaf: {
    flex: 1,
    overflow: "hidden",
    borderRadius: 32,
    borderTopLeftRadius: 14,
    borderBottomLeftRadius: 14,
    borderCurve: "continuous",
  },
});
