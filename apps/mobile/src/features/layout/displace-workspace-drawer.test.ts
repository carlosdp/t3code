import { describe, expect, it } from "vite-plus/test";

import {
  DISPLACE_EDGE_ACTIVATION_WIDTH,
  DISPLACE_SIDEBAR_PARALLAX,
  canStartEdgeOpenDrag,
  clampDrawerProgress,
  displaceDrawerOffsets,
  drawerProgressForDrag,
  shouldDisplaceDrawerOpenOnRelease,
} from "./displace-workspace-drawer";

describe("displace workspace drawer math", () => {
  it("clamps progress into [0, 1]", () => {
    expect(clampDrawerProgress(-0.4)).toBe(0);
    expect(clampDrawerProgress(0.5)).toBe(0.5);
    expect(clampDrawerProgress(1.8)).toBe(1);
    expect(clampDrawerProgress(Number.NaN)).toBe(0);
  });

  it("allows edge-open drags only within the leading edge zone when closed and swipeable", () => {
    expect(
      canStartEdgeOpenDrag({
        touchX: 20,
        safeAreaLeft: 0,
        isOpen: false,
        canSwipeOpen: true,
      }),
    ).toBe(true);
    expect(
      canStartEdgeOpenDrag({
        touchX: DISPLACE_EDGE_ACTIVATION_WIDTH + 1,
        safeAreaLeft: 0,
        isOpen: false,
        canSwipeOpen: true,
      }),
    ).toBe(false);
    expect(
      canStartEdgeOpenDrag({
        touchX: 60 + DISPLACE_EDGE_ACTIVATION_WIDTH,
        safeAreaLeft: 60,
        isOpen: false,
        canSwipeOpen: true,
      }),
    ).toBe(true);
    expect(
      canStartEdgeOpenDrag({
        touchX: 16,
        safeAreaLeft: 0,
        isOpen: true,
        canSwipeOpen: true,
      }),
    ).toBe(false);
    expect(
      canStartEdgeOpenDrag({
        touchX: 16,
        safeAreaLeft: 0,
        isOpen: false,
        canSwipeOpen: false,
      }),
    ).toBe(false);
  });

  it("tracks drag progress proportionally across the sidebar width", () => {
    expect(drawerProgressForDrag({ startProgress: 0, translationX: 180, sidebarWidth: 360 })).toBe(
      0.5,
    );
    expect(drawerProgressForDrag({ startProgress: 1, translationX: -90, sidebarWidth: 360 })).toBe(
      0.75,
    );
    expect(drawerProgressForDrag({ startProgress: 0, translationX: -50, sidebarWidth: 360 })).toBe(
      0,
    );
    expect(drawerProgressForDrag({ startProgress: 1, translationX: 100, sidebarWidth: 360 })).toBe(
      1,
    );
  });

  it("snaps open or closed based on flick velocity and directional distance thresholds", () => {
    // Opening from closed: flick right opens even with short distance.
    expect(
      shouldDisplaceDrawerOpenOnRelease({ startProgress: 0, currentProgress: 0.1, velocityX: 600 }),
    ).toBe(true);
    // Opening from closed: dragging past 30% opens without velocity.
    expect(
      shouldDisplaceDrawerOpenOnRelease({ startProgress: 0, currentProgress: 0.35, velocityX: 0 }),
    ).toBe(true);
    // Opening from closed: short drag without velocity snaps back closed.
    expect(
      shouldDisplaceDrawerOpenOnRelease({ startProgress: 0, currentProgress: 0.2, velocityX: 0 }),
    ).toBe(false);

    // Closing from open: flick left closes even from near-open.
    expect(
      shouldDisplaceDrawerOpenOnRelease({
        startProgress: 1,
        currentProgress: 0.9,
        velocityX: -600,
      }),
    ).toBe(false);
    // Closing from open: dragging thread left past 30% (< 0.7 remaining) closes.
    expect(
      shouldDisplaceDrawerOpenOnRelease({ startProgress: 1, currentProgress: 0.65, velocityX: 0 }),
    ).toBe(false);
    // Closing from open: slight drag left without velocity snaps back open.
    expect(
      shouldDisplaceDrawerOpenOnRelease({ startProgress: 1, currentProgress: 0.8, velocityX: 0 }),
    ).toBe(true);
  });

  it("displaces content right by sidebarWidth while applying subtle sidebar parallax", () => {
    expect(displaceDrawerOffsets(0, 360)).toEqual({
      contentTranslateX: 0,
      sidebarTranslateX: -360 * DISPLACE_SIDEBAR_PARALLAX,
    });
    expect(displaceDrawerOffsets(0.5, 360)).toEqual({
      contentTranslateX: 180,
      sidebarTranslateX: -180 * DISPLACE_SIDEBAR_PARALLAX,
    });
    expect(displaceDrawerOffsets(1, 360)).toEqual({
      contentTranslateX: 360,
      sidebarTranslateX: -0,
    });
  });
});
