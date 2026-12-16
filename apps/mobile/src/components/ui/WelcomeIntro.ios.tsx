import { contentOpacity, splashLift } from "@t3tools/client-runtime/welcome-motion";
import { Image, type ImageRef } from "expo-image";
import * as SplashScreen from "expo-splash-screen";
import { useEffect, useLayoutEffect, useRef, type ComponentRef, type ReactNode } from "react";
import { useWindowDimensions, View } from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useLaunchSplashHidden } from "../../lib/launch-splash";
import { useControlTheme } from "./useControlTheme";

type Scheme = "light" | "dark";
const sources: Record<Scheme, number> = {
  light: require("../../../assets/splash/welcome-light.png"),
  dark: require("../../../assets/splash/welcome-dark.png"),
};
const decoded: Partial<Record<Scheme, ImageRef>> = {};

export async function preloadWelcomeArt(scheme: Scheme) {
  if (!decoded[scheme]) decoded[scheme] = await Image.loadAsync(sources[scheme]);
}

const LIFT_MS = 800;

export function WelcomeIntro({ children }: { children: ReactNode }) {
  const { colorScheme } = useControlTheme();
  const image = decoded[colorScheme];
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  // The launch storyboard centers the square in the full window, outside safe-area layout.
  const splashSize = Math.min(360, width, height);
  const slotSize = Math.min(splashSize, Math.max(140, height - insets.top - insets.bottom - 322));
  const slot = useRef<ComponentRef<typeof View>>(null);
  const offset = useSharedValue(0);
  const reduced = useReducedMotion();
  const clock = useSharedValue(reduced ? LIFT_MS : 0);
  const splashHidden = useLaunchSplashHidden();

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Measure the untransformed slot before iOS uncovers Welcome.
  useLayoutEffect(() => {
    if (reduced || slotSize <= 0 || clock.get() > 0) return;
    slot.current?.measureInWindow((_, y, _width, h) => {
      if (h <= 0) return;
      offset.set(height / 2 - (y + h / 2));
      // Cross-fading a stationary copy over the moving one would double the artwork.
      if (!splashHidden && image) SplashScreen.setOptions({ fade: false });
    });
  }, [clock, height, image, offset, reduced, slotSize, splashHidden]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- The native splash controls when the lift can start.
  useEffect(() => {
    if (splashHidden && !reduced) {
      clock.set(withTiming(LIFT_MS, { duration: LIFT_MS, easing: Easing.linear }));
    }
  }, [clock, reduced, splashHidden]);

  const artStyle = useAnimatedStyle(() => {
    const lift = splashLift(clock.get());
    return {
      transform: [
        { translateY: offset.get() * lift },
        { scale: 1 + (splashSize / Math.max(1, slotSize) - 1) * lift },
      ],
    };
  });
  const contentStyle = useAnimatedStyle(() => ({ opacity: contentOpacity(clock.get()) }));

  return (
    <>
      <View ref={slot} pointerEvents="none" style={{ width: slotSize, height: slotSize }}>
        <Animated.View style={artStyle}>
          <Image
            accessible={false}
            source={image ?? sources[colorScheme]}
            contentFit="contain"
            allowDownscaling={false}
            transition={null}
            style={{ width: slotSize, height: slotSize }}
          />
        </Animated.View>
      </View>
      <Animated.View className="mt-4 w-full max-w-[432px] items-center px-6" style={contentStyle}>
        {children}
      </Animated.View>
    </>
  );
}
