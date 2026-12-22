import type { NativeLayoutMetrics } from "../../lib/reserved-regions";
import type { SpaceFocusLayout } from "../space/space-document";
import type { Hire } from "./hire-session";

const BUTTON = 48;
export const PROJECT_ROW = 42;
/** How far the thumb leaves the bar before letting go calls it off, and how far back undoes that. */
export const AWAY = { on: 88, off: 62 } as const;

export interface HireLayout {
  /** The rail's New chat button. */
  readonly button: { readonly x: number; readonly y: number; readonly size: number };
  /** Which side of the content the rail, and so the thumb, is on. */
  readonly side: 1 | -1;
  readonly left: number;
  readonly right: number;
  /** The words sit level with the thumb and grow upward, clear of it. */
  readonly wordsBottom: number;
  readonly wordsMaxHeight: number;
  readonly listTop: number;
  readonly listWidth: number;
  /** How many projects fit above the bottom edge. */
  readonly rows: number;
  readonly scale: number;
  readonly feet: number;
  readonly beside: number;
  /** Where they back off to when the thumb comes their way. */
  readonly backedOff: number;
}

/**
 * UIKit lays New chat out as the first item of the vertical bar, right under the status cluster.
 * It reports the cluster but not the item, so the button's place follows from the cluster's.
 */
export function hireLayout(metrics: NativeLayoutMetrics | null): HireLayout | null {
  if (!metrics?.hasHinge || metrics.verticalBarEdge === "none") return null;
  const { width, height, safeArea, reservedRegions } = metrics;
  const side = metrics.verticalBarEdge === "right" ? 1 : -1;
  const cluster = reservedRegions.find(
    (region) =>
      region.kind === "occlusion" &&
      region.y <= 0 &&
      // Wider than the bar, it is not the cluster New chat hangs from.
      region.width <= 120 &&
      (side === 1 ? region.x + region.width >= width - 1 : region.x <= 1),
  );
  if (!cluster) return null;
  const button = {
    x: side === 1 ? cluster.x + 12 : cluster.x + cluster.width - 12 - BUTTON,
    y: cluster.y + cluster.height,
    size: BUTTON,
  };
  const hinge = reservedRegions.find(
    (region) => region.kind === "division" && region.height >= height / 2,
  );
  const inset = 14;
  // Keep to the thumb's side of an open Duo, and clear of the fold while there is one.
  const column = width >= 800 && !hinge ? 500 : 376;
  const left = Math.max(
    side === 1 && hinge ? hinge.x + hinge.width + inset : safeArea.left + inset,
    side === 1 ? width - safeArea.right - inset - column : 0,
  );
  const right = Math.min(
    side === -1 && hinge ? hinge.x - inset : width - safeArea.right - inset,
    side === -1 ? safeArea.left + inset + column : width,
  );
  const middle = button.y + BUTTON / 2;
  const wordsBottom = Math.round(middle + 40);
  const scale = Math.max(
    1.25,
    Math.min(2.3, (height - wordsBottom - 40) / 190, (right - left - 160) / 92),
  );
  // Their helper needs the wider reach; the hand at their ear, on the thumb's side, does not.
  const reach = 62 * scale;
  const hand = 30 * scale;
  return {
    button,
    side,
    left,
    right,
    wordsBottom,
    wordsMaxHeight: wordsBottom - Math.max(14, safeArea.top + 6),
    listTop: wordsBottom + 24,
    rows: Math.max(
      2,
      Math.min(
        5,
        Math.floor((height - Math.max(12, safeArea.bottom) - wordsBottom - 24) / PROJECT_ROW),
      ),
    ),
    listWidth: Math.max(140, Math.min(216, right - left - hand - reach - 8)),
    scale,
    feet: Math.round(wordsBottom + 14 + 99 * scale),
    beside: side === 1 ? right - hand : left + hand,
    backedOff: side === 1 ? left + reach + 4 : right - reach - 4,
  };
}

export function hireFocus(hire: Hire, layout: HireLayout): SpaceFocusLayout {
  const { note, phase, live, away } = hire;
  const agreed =
    note === "queued" || note === "ready" || phase === "taking" || phase === "drafting";
  const mood =
    away || (note !== null && !agreed)
      ? "shrug"
      : agreed
        ? "nod"
        : phase === "listening" && live
          ? "listen"
          : "wait";
  const width = 131 * layout.scale;
  const height = 125 * layout.scale;
  return {
    hiring: hire.metadata.threadId,
    hold: { mood, side: layout.side },
    x: Math.round((away ? layout.backedOff : layout.beside) - width / 2),
    y: Math.round(layout.feet - 0.76 * height),
    width,
    height,
  };
}
