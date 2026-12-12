export const DISPLACE_EDGE_ACTIVATION_WIDTH = 72;
export const DISPLACE_DRAG_ACTIVATION_DISTANCE = 12;
export const DISPLACE_OPEN_THRESHOLD = 0.3;
export const DISPLACE_CLOSE_THRESHOLD = 0.7;
export const DISPLACE_SNAP_VELOCITY = 350;
export const DISPLACE_SIDEBAR_PARALLAX = 0.22;

export function clampDrawerProgress(progress: number): number {
  "worklet";
  if (!Number.isFinite(progress)) return 0;
  return Math.min(Math.max(progress, 0), 1);
}

export function canStartEdgeOpenDrag(input: {
  readonly touchX: number;
  readonly safeAreaLeft: number;
  readonly isOpen: boolean;
  readonly canSwipeOpen: boolean;
}): boolean {
  "worklet";
  if (input.isOpen || !input.canSwipeOpen) return false;
  return input.touchX <= Math.max(0, input.safeAreaLeft) + DISPLACE_EDGE_ACTIVATION_WIDTH;
}

export function drawerProgressForDrag(input: {
  readonly startProgress: number;
  readonly translationX: number;
  readonly sidebarWidth: number;
}): number {
  "worklet";
  if (input.sidebarWidth <= 0) return input.startProgress >= 0.5 ? 1 : 0;
  return clampDrawerProgress(input.startProgress + input.translationX / input.sidebarWidth);
}

export function shouldDisplaceDrawerOpenOnRelease(input: {
  readonly startProgress: number;
  readonly currentProgress: number;
  readonly velocityX: number;
}): boolean {
  "worklet";
  if (input.velocityX > DISPLACE_SNAP_VELOCITY) return true;
  if (input.velocityX < -DISPLACE_SNAP_VELOCITY) return false;
  if (input.startProgress < 0.5) {
    return input.currentProgress >= DISPLACE_OPEN_THRESHOLD;
  }
  return input.currentProgress > DISPLACE_CLOSE_THRESHOLD;
}

export function displaceDrawerOffsets(progress: number, sidebarWidth: number) {
  "worklet";
  const clamped = clampDrawerProgress(progress);
  return {
    contentTranslateX: clamped * sidebarWidth,
    sidebarTranslateX: -(1 - clamped) * sidebarWidth * DISPLACE_SIDEBAR_PARALLAX,
  };
}
