import type { NativeStackHeaderItem } from "@react-navigation/native-stack";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { StackHeaderConfigProps } from "react-native-screens";
import { expect, it, vi } from "vite-plus/test";

const bridge = vi.hoisted(() => ({
  hidden: undefined as StackHeaderConfigProps["hidden"],
  ios: undefined as StackHeaderConfigProps["ios"],
}));

vi.mock("react-native", () => ({ StyleSheet: { flatten: (style: unknown) => style } }));
vi.mock("react-native-keyboard-controller", () => ({
  KeyboardController: { dismiss: vi.fn() },
  useKeyboardState: () => false,
}));
vi.mock("../lib/useMobileNavigationTheme", () => ({
  useMobileNavigationTheme: () => ({ colors: { card: "white" } }),
}));
vi.mock("./native-layout-metrics", () => ({
  useDeviceType: () => "phone",
  useNativeLayoutMetrics: () => null,
}));
vi.mock("react-native-screens", () => ({
  Stack: {
    HeaderConfig: ({ hidden, ios }: StackHeaderConfigProps) => {
      bridge.hidden = hidden;
      bridge.ios = ios;
      return null;
    },
  },
}));

import { V5StackHeader } from "./V5StackHeader.ios";
import { NativeWorkspaceTabActivityContext } from "./v5-workspace-context";

it("keeps one New chat action on the Duo rail when switching between columns and Honey", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = createRoot(document.createElement("div"));
  const onPress = vi.fn();
  const activity = {
    active: true,
    isActive: () => true,
    railCompose: { label: "New chat", onPress },
  };
  try {
    for (const [column, headerShown, placement] of [
      ["primary", true, null],
      ["detail", true, "trailingItems"],
      [undefined, false, "trailingItems"],
      [undefined, true, "trailingItems"],
    ] as const) {
      act(() =>
        root.render(
          <NativeWorkspaceTabActivityContext value={activity}>
            <V5StackHeader
              canGoBack={false}
              {...(column && { column })}
              options={{
                headerShown,
                ...(!headerShown && {
                  unstable_headerRightItems: () => [{ type: "button", label: "Search", onPress }],
                }),
              }}
            />
          </NativeWorkspaceTabActivityContext>,
        ),
      );
      expect(bridge.hidden).toBe(false);
      for (const slot of ["trailingItems", "toolbarItems"] as const) {
        const items = bridge.ios?.[slot] ?? [];
        expect(items).toHaveLength(slot === placement ? 1 : 0);
        if (slot === placement)
          expect(items[0]).toMatchObject({ axisBehavior: "verticalPreferred", onPress });
      }
    }
    const back = vi.fn();
    act(() =>
      root.render(
        <NativeWorkspaceTabActivityContext
          value={{ ...activity, railBack: { label: "Chats", onPress: back } }}
        >
          <V5StackHeader canGoBack={false} options={{ headerShown: false }} />
        </NativeWorkspaceTabActivityContext>,
      ),
    );
    expect(bridge.hidden).toBe(false);
    expect(bridge.ios?.trailingItems).toMatchObject([
      { axisBehavior: "verticalPreferred", onPress: back, icon: { name: "chevron.backward" } },
      { axisBehavior: "verticalPreferred", onPress },
    ]);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it.each(["leadingItems", "trailingItems", "toolbarItems"] as const)(
  "updates native enabled state after permissions change in %s",
  (placement) => {
    bridge.ios = undefined;
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const root = createRoot(document.createElement("div"));
    const onPress = () => {};
    try {
      for (const disabled of [true, false, undefined, true]) {
        const items: NativeStackHeaderItem[] = [
          { type: "button", label: "Files", disabled, onPress },
          {
            type: "menu",
            label: "Terminal",
            disabled,
            menu: { items: [{ type: "action", label: "Open terminal", onPress }] },
          },
        ];
        act(() =>
          root.render(
            <V5StackHeader
              canGoBack={false}
              options={{
                unstable_headerLeftItems: () => (placement === "leadingItems" ? items : []),
                unstable_headerRightItems: () => (placement === "trailingItems" ? items : []),
                unstable_headerToolbarItems: () => (placement === "toolbarItems" ? items : []),
              }}
            />,
          ),
        );
        const nativeItems = (bridge.ios as StackHeaderConfigProps["ios"])?.[placement];
        expect(nativeItems).toHaveLength(2);
        for (const item of nativeItems ?? []) {
          if (item.type !== "item" || "render" in item)
            throw new Error("Expected a native bar item");
          // RNSHeaderContentFactory sets UIBarButtonItem.enabled to !item.disabled.
          expect(!item.disabled).toBe(!disabled);
        }
      }
    } finally {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    }
  },
);
