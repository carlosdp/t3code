import { act, useRef, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

import { DISPLACE_SIDEBAR_PARALLAX } from "./displace-workspace-drawer";

type StyleEntry = Record<string, unknown> | (() => Record<string, unknown>);

const captured = vi.hoisted(() => ({
  views: new Map<string, unknown>(),
}));

function makeGestureChain() {
  const chain: Record<string, (...args: unknown[]) => unknown> = {};
  for (const method of [
    "manualActivation",
    "activeOffsetX",
    "failOffsetY",
    "onTouchesDown",
    "onTouchesMove",
    "onTouchesUp",
    "onStart",
    "onUpdate",
    "onEnd",
    "onFinalize",
  ]) {
    chain[method] = () => chain;
  }
  return chain;
}

function resolveStyle(style: unknown): Record<string, unknown> {
  if (typeof style === "function") {
    return resolveStyle((style as () => StyleEntry)());
  }
  if (Array.isArray(style)) {
    return Object.assign({}, ...style.map(resolveStyle));
  }
  return style && typeof style === "object" ? (style as Record<string, unknown>) : {};
}

vi.mock("../../components/ui/useControlTheme", () => ({
  useControlTheme: () => ({
    colorScheme: "light" as const,
    colors: { "--color-border": "#cccccc" },
  }),
}));

vi.mock("react-native", () => ({
  Keyboard: { dismiss: vi.fn() },
  StyleSheet: {
    absoluteFill: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0 },
    create: <T extends Record<string, unknown>>(styles: T) => styles,
    hairlineWidth: 0.5,
  },
  View: ({ children }: { readonly children?: ReactNode }) => children ?? null,
}));

vi.mock("react-native-gesture-handler", () => ({
  Gesture: {
    Pan: () => makeGestureChain(),
    Tap: () => makeGestureChain(),
    Race: () => makeGestureChain(),
  },
  GestureDetector: ({ children }: { readonly children?: ReactNode }) => children ?? null,
  GestureHandlerRootView: ({ children }: { readonly children?: ReactNode }) => children ?? null,
}));

vi.mock("react-native-reanimated", () => ({
  default: {
    View: ({
      children,
      style,
      testID,
    }: {
      readonly children?: ReactNode;
      readonly style?: unknown;
      readonly testID?: string;
    }) => {
      const flat = resolveStyle(style);
      if (flat.zIndex === 1) captured.views.set("sidebar", style);
      if (flat.zIndex === 2) captured.views.set("content", style);
      if (testID) captured.views.set(testID, style);
      return children ?? null;
    },
  },
  interpolate: (value: number, inputRange: number[], outputRange: number[]) => {
    const firstInput = inputRange[0] ?? 0;
    const lastInput = inputRange.at(-1) ?? 1;
    if (value <= firstInput) return outputRange[0] ?? 0;
    if (value >= lastInput) return outputRange.at(-1) ?? 0;
    return outputRange[1] ?? 0;
  },
  runOnJS: (fn: (...args: unknown[]) => unknown) => fn,
  useAnimatedStyle: (factory: () => Record<string, unknown>) => factory,
  useReducedMotion: () => false,
  useSharedValue: <T,>(initial: T) => {
    const ref = useRef<{ get: () => T; set: (next: T) => void } | null>(null);
    if (ref.current === null) {
      let value = initial;
      ref.current = {
        get: () => value,
        set: (next: T) => {
          value = next;
        },
      };
    }
    return ref.current;
  },
  withSpring: <T,>(target: T) => target,
  withTiming: <T,>(target: T) => target,
}));

import { DisplaceWorkspaceDrawer } from "./DisplaceWorkspaceDrawer.ios";

it("positions sidebar and content via layout left rather than transform across open and close", () => {
  captured.views.clear();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = createRoot(document.createElement("div"));
  const renderDrawer = (open: boolean) => (
    <DisplaceWorkspaceDrawer
      open={open}
      onOpenChange={() => {}}
      sidebarWidth={360}
      viewportWidth={951}
      safeAreaLeft={8}
      canSwipeOpen
      sidebar={null}
      content={null}
    />
  );

  try {
    act(() => root.render(renderDrawer(true)));
    const openSidebar = resolveStyle(captured.views.get("sidebar"));
    const openContent = resolveStyle(captured.views.get("content"));
    expect(openSidebar).toMatchObject({ width: 360, left: -0 });
    expect(openSidebar).not.toHaveProperty("transform");
    expect(openContent).toMatchObject({ width: 951, left: 360 });
    expect(openContent).not.toHaveProperty("transform");

    act(() => root.render(renderDrawer(false)));
    const closedSidebar = resolveStyle(captured.views.get("sidebar"));
    const closedContent = resolveStyle(captured.views.get("content"));
    expect(closedSidebar).toMatchObject({
      width: 360,
      left: -360 * DISPLACE_SIDEBAR_PARALLAX,
    });
    expect(closedSidebar).not.toHaveProperty("transform");
    expect(closedContent).toMatchObject({ width: 951, left: 0 });
    expect(closedContent).not.toHaveProperty("transform");
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
