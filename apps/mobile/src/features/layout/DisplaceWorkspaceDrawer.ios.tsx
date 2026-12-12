import { useGT } from "gt-react-native";
import { useEffect, type ReactNode } from "react";
import { Keyboard, StyleSheet, View } from "react-native";
import { Gesture, GestureDetector, GestureHandlerRootView } from "react-native-gesture-handler";
import Animated, {
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { useControlTheme } from "../../components/ui/useControlTheme";
import {
  DISPLACE_DRAG_ACTIVATION_DISTANCE,
  canStartEdgeOpenDrag,
  displaceDrawerOffsets,
  drawerProgressForDrag,
  shouldDisplaceDrawerOpenOnRelease,
} from "./displace-workspace-drawer";

const DRAWER_SPRING_CONFIG = {
  damping: 36,
  stiffness: 380,
  mass: 1,
  overshootClamping: true,
} as const;

const DRAWER_REDUCED_MOTION_TIMING = {
  duration: 180,
} as const;

function dismissKeyboard() {
  Keyboard.dismiss();
}

export function DisplaceWorkspaceDrawer(props: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly sidebarWidth: number;
  readonly viewportWidth: number;
  readonly safeAreaLeft: number;
  readonly canSwipeOpen: boolean;
  readonly sidebar: ReactNode;
  readonly content: ReactNode;
  readonly testID?: string;
}) {
  const {
    open,
    onOpenChange,
    sidebarWidth,
    viewportWidth,
    safeAreaLeft,
    canSwipeOpen,
    sidebar,
    content,
    testID,
  } = props;
  const gt = useGT();
  const { colorScheme, colors } = useControlTheme();
  const reduceMotion = useReducedMotion();

  const openProgress = useSharedValue(open ? 1 : 0);
  const openShared = useSharedValue(open);
  const canSwipeOpenShared = useSharedValue(canSwipeOpen);
  const sidebarWidthShared = useSharedValue(sidebarWidth);
  const safeAreaLeftShared = useSharedValue(safeAreaLeft);
  const reduceMotionShared = useSharedValue(reduceMotion);
  const dragging = useSharedValue(false);
  const dragStartProgress = useSharedValue(open ? 1 : 0);
  const edgeTouchStartX = useSharedValue(0);
  const edgeTouchStartY = useSharedValue(0);
  const edgeTouchEligible = useSharedValue(false);

  // oxlint-disable-next-line react/capitalized-calls -- Gesture.Pan is a gesture factory, not a React component.
  const edgeOpenPan = Gesture.Pan()
    .manualActivation(true)
    .onTouchesDown((event, stateManager) => {
      "worklet";
      if (event.numberOfTouches !== 1) {
        edgeTouchEligible.set(false);
        stateManager.fail();
        return;
      }
      const touch = event.allTouches[0];
      if (!touch) {
        edgeTouchEligible.set(false);
        stateManager.fail();
        return;
      }
      const eligible = canStartEdgeOpenDrag({
        touchX: touch.x,
        safeAreaLeft: safeAreaLeftShared.get(),
        isOpen: openShared.get(),
        canSwipeOpen: canSwipeOpenShared.get(),
      });
      edgeTouchEligible.set(eligible);
      if (!eligible) {
        stateManager.fail();
        return;
      }
      edgeTouchStartX.set(touch.x);
      edgeTouchStartY.set(touch.y);
    })
    .onTouchesMove((event, stateManager) => {
      "worklet";
      if (!edgeTouchEligible.get()) {
        stateManager.fail();
        return;
      }
      const touch = event.allTouches[0];
      if (!touch) return;
      const dx = touch.x - edgeTouchStartX.get();
      const dy = touch.y - edgeTouchStartY.get();
      if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) {
        edgeTouchEligible.set(false);
        stateManager.fail();
        return;
      }
      if (dx < -10) {
        edgeTouchEligible.set(false);
        stateManager.fail();
        return;
      }
      if (dx >= DISPLACE_DRAG_ACTIVATION_DISTANCE && dx > Math.abs(dy) * 1.15) {
        stateManager.activate();
      }
    })
    .onTouchesUp((_event, stateManager) => {
      "worklet";
      if (!dragging.get()) {
        edgeTouchEligible.set(false);
        stateManager.fail();
      }
    })
    .onStart(() => {
      "worklet";
      dragging.set(true);
      dragStartProgress.set(openProgress.get());
      runOnJS(dismissKeyboard)();
    })
    .onUpdate((event) => {
      "worklet";
      openProgress.set(
        drawerProgressForDrag({
          startProgress: dragStartProgress.get(),
          translationX: event.translationX,
          sidebarWidth: sidebarWidthShared.get(),
        }),
      );
    })
    .onEnd((event) => {
      "worklet";
      const width = Math.max(1, sidebarWidthShared.get());
      const nextOpen = shouldDisplaceDrawerOpenOnRelease({
        startProgress: dragStartProgress.get(),
        currentProgress: openProgress.get(),
        velocityX: event.velocityX,
      });
      const target = nextOpen ? 1 : 0;
      dragging.set(false);
      edgeTouchEligible.set(false);
      openShared.set(nextOpen);
      openProgress.set(
        reduceMotionShared.get()
          ? withTiming(target, DRAWER_REDUCED_MOTION_TIMING)
          : withSpring(target, {
              ...DRAWER_SPRING_CONFIG,
              velocity: event.velocityX / width,
            }),
      );
      runOnJS(onOpenChange)(nextOpen);
    })
    .onFinalize((_event, success) => {
      "worklet";
      edgeTouchEligible.set(false);
      if (!success && dragging.get()) {
        dragging.set(false);
        const target = openShared.get() ? 1 : 0;
        openProgress.set(
          reduceMotionShared.get()
            ? withTiming(target, DRAWER_REDUCED_MOTION_TIMING)
            : withSpring(target, DRAWER_SPRING_CONFIG),
        );
      }
    });

  // oxlint-disable-next-line react/capitalized-calls -- Gesture.Pan is a gesture factory, not a React component.
  const dismissPan = Gesture.Pan()
    .activeOffsetX([-10, 10])
    .failOffsetY([-24, 24])
    .onStart(() => {
      "worklet";
      dragging.set(true);
      dragStartProgress.set(openProgress.get());
    })
    .onUpdate((event) => {
      "worklet";
      openProgress.set(
        drawerProgressForDrag({
          startProgress: dragStartProgress.get(),
          translationX: event.translationX,
          sidebarWidth: sidebarWidthShared.get(),
        }),
      );
    })
    .onEnd((event) => {
      "worklet";
      const width = Math.max(1, sidebarWidthShared.get());
      const nextOpen = shouldDisplaceDrawerOpenOnRelease({
        startProgress: dragStartProgress.get(),
        currentProgress: openProgress.get(),
        velocityX: event.velocityX,
      });
      const target = nextOpen ? 1 : 0;
      dragging.set(false);
      openShared.set(nextOpen);
      openProgress.set(
        reduceMotionShared.get()
          ? withTiming(target, DRAWER_REDUCED_MOTION_TIMING)
          : withSpring(target, {
              ...DRAWER_SPRING_CONFIG,
              velocity: event.velocityX / width,
            }),
      );
      runOnJS(onOpenChange)(nextOpen);
    })
    .onFinalize((_event, success) => {
      "worklet";
      if (!success && dragging.get()) {
        dragging.set(false);
        const target = openShared.get() ? 1 : 0;
        openProgress.set(
          reduceMotionShared.get()
            ? withTiming(target, DRAWER_REDUCED_MOTION_TIMING)
            : withSpring(target, DRAWER_SPRING_CONFIG),
        );
      }
    });

  // oxlint-disable-next-line react/capitalized-calls -- Gesture.Tap is a gesture factory, not a React component.
  const dismissTap = Gesture.Tap().onEnd((_event, success) => {
    "worklet";
    if (!success) return;
    openShared.set(false);
    openProgress.set(
      reduceMotionShared.get()
        ? withTiming(0, DRAWER_REDUCED_MOTION_TIMING)
        : withSpring(0, DRAWER_SPRING_CONFIG),
    );
    runOnJS(onOpenChange)(false);
  });

  // oxlint-disable-next-line react/capitalized-calls -- Gesture.Race is a gesture factory, not a React component.
  const dismissGesture = Gesture.Race(dismissPan, dismissTap);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- syncs layout/prop inputs and programmatic open transitions into Reanimated shared values
  useEffect(() => {
    openShared.set(open);
    canSwipeOpenShared.set(canSwipeOpen);
    sidebarWidthShared.set(sidebarWidth);
    safeAreaLeftShared.set(safeAreaLeft);
    reduceMotionShared.set(reduceMotion);
    if (!dragging.get()) {
      const target = open ? 1 : 0;
      openProgress.set(
        reduceMotion
          ? withTiming(target, DRAWER_REDUCED_MOTION_TIMING)
          : withSpring(target, DRAWER_SPRING_CONFIG),
      );
    }
  }, [
    canSwipeOpen,
    canSwipeOpenShared,
    dragging,
    open,
    openProgress,
    openShared,
    reduceMotion,
    reduceMotionShared,
    safeAreaLeft,
    safeAreaLeftShared,
    sidebarWidth,
    sidebarWidthShared,
  ]);

  // Position via `left` instead of `transform: translateX`: Fabric writes transforms directly to
  // `CALayer.transform`, which bypasses UIKit geometry and safe-area updates for nested nav bars.
  const sidebarAnimatedStyle = useAnimatedStyle(() => {
    const { sidebarTranslateX } = displaceDrawerOffsets(
      openProgress.get(),
      sidebarWidthShared.get(),
    );
    return {
      left: sidebarTranslateX,
    };
  });

  const contentAnimatedStyle = useAnimatedStyle(() => {
    const { contentTranslateX } = displaceDrawerOffsets(
      openProgress.get(),
      sidebarWidthShared.get(),
    );
    return {
      left: contentTranslateX,
      shadowOpacity: interpolate(openProgress.get(), [0, 0.12, 1], [0, 0.14, 0.2]),
    };
  });

  const edgeSeparatorAnimatedStyle = useAnimatedStyle(() => ({
    opacity: interpolate(openProgress.get(), [0, 0.12, 1], [0, 1, 1]),
  }));

  const maxScrimOpacity = colorScheme === "dark" ? 0.18 : 0.06;
  const scrimAnimatedStyle = useAnimatedStyle(() => ({
    opacity: openProgress.get() * maxScrimOpacity,
  }));

  return (
    <GestureHandlerRootView
      testID={testID}
      className="flex-1 overflow-hidden bg-drawer"
      collapsable={false}
    >
      <Animated.View
        accessibilityElementsHidden={!open}
        importantForAccessibility={open ? "auto" : "no-hide-descendants"}
        pointerEvents={open ? "auto" : "none"}
        collapsable={false}
        style={[styles.sidebar, { width: sidebarWidth }, sidebarAnimatedStyle]}
      >
        {sidebar}
      </Animated.View>

      <GestureDetector gesture={edgeOpenPan}>
        <Animated.View
          collapsable={false}
          className="bg-screen"
          style={[styles.content, { width: viewportWidth }, contentAnimatedStyle]}
        >
          <View
            className="flex-1 flex-row"
            accessibilityElementsHidden={open}
            importantForAccessibility={open ? "no-hide-descendants" : "auto"}
            collapsable={false}
          >
            {content}
          </View>

          <Animated.View
            pointerEvents="none"
            style={[
              styles.leadingDivider,
              { backgroundColor: colors["--color-border"] },
              edgeSeparatorAnimatedStyle,
            ]}
          />

          <GestureDetector gesture={dismissGesture}>
            <Animated.View
              testID="workspace-displace-dismiss-overlay"
              accessible={open}
              accessibilityRole="button"
              accessibilityLabel={gt`Hide sidebar`}
              pointerEvents={open ? "auto" : "none"}
              collapsable={false}
              style={[StyleSheet.absoluteFill, styles.dismissOverlay, scrimAnimatedStyle]}
            />
          </GestureDetector>
        </Animated.View>
      </GestureDetector>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  sidebar: {
    position: "absolute",
    top: 0,
    bottom: 0,
    left: 0,
    zIndex: 1,
  },
  content: {
    position: "absolute",
    top: 0,
    bottom: 0,
    left: 0,
    zIndex: 2,
    shadowColor: "#000000",
    shadowOffset: { width: -6, height: 0 },
    shadowRadius: 18,
  },
  leadingDivider: {
    position: "absolute",
    top: 0,
    bottom: 0,
    left: 0,
    width: StyleSheet.hairlineWidth,
    zIndex: 15,
  },
  dismissOverlay: {
    backgroundColor: "#000000",
    zIndex: 20,
  },
});
