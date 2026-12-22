import { useSyncExternalStore } from "react";
import { AccessibilityInfo, AppState } from "react-native";

type Listener = () => void;

export function subscribeAppState(onChange: Listener): () => void {
  const subscription = AppState.addEventListener("change", () => onChange());
  return () => subscription.remove();
}

export function isAppActive(): boolean {
  return AppState.currentState === "active";
}

/** Runs `onActive` each time the app returns to the foreground. */
export function subscribeAppActive(onActive: Listener): () => void {
  const subscription = AppState.addEventListener("change", (state) => {
    if (state === "active") onActive();
  });
  return () => subscription.remove();
}

export function useAppActive(): boolean {
  return useSyncExternalStore(subscribeAppState, isAppActive);
}

function isAppForeground(): boolean {
  return AppState.currentState !== "background";
}

/**
 * True unless the app is backgrounded. Unlike useAppActive, the transient
 * "inactive" state (Control Center, the app switcher, a system prompt) still
 * counts as foreground, so live streams do not reconnect around it.
 */
export function useAppForeground(): boolean {
  return useSyncExternalStore(subscribeAppState, isAppForeground);
}

function accessibilitySetting(
  event: "reduceMotionChanged" | "screenReaderChanged",
  seed: () => Promise<boolean>,
) {
  // Null until the native seed resolves; read as on so animated consumers never start motion a
  // reduce-motion user has turned off.
  let enabled: boolean | null = null;
  const listeners = new Set<Listener>();
  let observing = false;
  const set = (next: boolean) => {
    if (next === enabled) return;
    enabled = next;
    for (const listener of listeners) listener();
  };
  return {
    read: () => enabled ?? true,
    subscribe(onChange: Listener): () => void {
      listeners.add(onChange);
      // The native listener outlives its subscribers so the value stays current between them. Dropping
      // it made every thread open start from unknown and re-render each feed row when the seed landed.
      if (!observing) {
        observing = true;
        AccessibilityInfo.addEventListener(event, set);
        void seed().then(set, () => undefined);
      }
      return () => {
        listeners.delete(onChange);
      };
    },
  };
}

const reduceMotion = accessibilitySetting("reduceMotionChanged", () =>
  AccessibilityInfo.isReduceMotionEnabled(),
);
const screenReader = accessibilitySetting("screenReaderChanged", () =>
  AccessibilityInfo.isScreenReaderEnabled(),
);

export const subscribeReduceMotion = reduceMotion.subscribe;
export const readReduceMotionEnabled = reduceMotion.read;

export function useReduceMotionEnabled(): boolean {
  return useSyncExternalStore(reduceMotion.subscribe, reduceMotion.read);
}

/** True while VoiceOver or TalkBack is on, and until that is known. */
export function useScreenReaderEnabled(): boolean {
  return useSyncExternalStore(screenReader.subscribe, screenReader.read);
}
