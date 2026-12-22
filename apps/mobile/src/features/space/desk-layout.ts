import type { NativeLayoutMetrics } from "../../lib/reserved-regions";
import type { SpaceDesk } from "./space-document";

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

export interface DeskLayout {
  /** Back shows only its arrow, beside the words. */
  readonly shortBack: boolean;
  readonly scene: Pick<SpaceDesk, "stage" | "x" | "y" | "scale">;
  readonly speech: {
    readonly left: number;
    readonly width: number;
    readonly top: number;
    readonly height: number;
  };
  /** Where the card may stand. */
  readonly card: {
    readonly left: number;
    readonly right: number;
    readonly top: number;
    readonly bottom: number;
    /** The counter stands on the card's top edge, so its size cannot follow each request. */
    readonly fill: boolean;
    readonly columns: boolean;
  };
}

/** Where the vertical bar carries Back and New chat, as on the Duo outside unfolded portrait. */
export function deskRail(metrics: NativeLayoutMetrics | null) {
  return metrics?.hasHinge === true && metrics.verticalBarEdge !== "none";
}

/**
 * Side by side when the window is wide, with the fold as the gap. Otherwise the card sits under
 * the counter, below the fold.
 */
export function deskLayout(input: {
  readonly width: number;
  readonly height: number;
  readonly insets: { readonly top: number; readonly left: number; readonly right: number };
  readonly metrics: NativeLayoutMetrics | null;
  readonly bottomClearance: number;
  readonly keyboard: number;
  readonly fontScale: number;
  readonly replying: boolean;
  /** Gives the card the whole height, for text it cannot show otherwise. */
  readonly reading: boolean;
}): DeskLayout {
  const { width, height, insets, metrics, keyboard } = input;
  const start = insets.left;
  const end = width - insets.right;
  const rail = deskRail(metrics);
  const grown = clamp(input.fontScale, 1, 1.4);
  const covered = Math.max(
    0,
    ...(metrics?.reservedRegions ?? [])
      .filter(
        ({ kind, x, y, width: across }) =>
          kind === "occlusion" && y < height / 3 && x < end && x + across > start,
      )
      .map((region) => region.y + region.height),
  );
  const clear = Math.max(insets.top, covered, 4);
  // Without a rail, Back stands on the page. A short one has no row to spare for it.
  const beside = !rail && height < 800;
  const top = clear + (rail || beside ? 8 : 60);
  const margin = beside ? 64 : 10;
  const bent = metrics?.reservedRegions.find((region) =>
    region.kind !== "division"
      ? false
      : width > height
        ? region.height >= height / 2
        : region.width >= width / 2,
  );
  // UIKit only reports the fold while it is bent. Opened flat, it is still across the middle.
  const middle = Math.max(width, height) / 2 - 20;
  const fold =
    bent ??
    (!metrics?.hasHinge || Math.max(width, height) < 900
      ? undefined
      : width > height
        ? { x: middle, y: 0, width: 40, height }
        : { x: 0, y: middle, width, height: 40 });

  if (width > height) {
    const below = keyboard || (rail ? 0 : input.bottomClearance);
    const floor = height - below;
    const seam = fold ? fold.x : Math.round(start + (end - start) * 0.47);
    const across = fold ? Math.max(fold.width, 14) : 6;
    const room = seam - start;
    const bubble = 118 * grown;
    const scale = clamp(Math.min(room / 240, (floor - top - bubble) / 160), 0.7, 2.05);
    // The counter stops short of the seam, where people dissolve.
    const x = Math.min(start + room * 0.62, seam - 40 - 85 * scale);
    // Centre the words, the person and the counter together, on the same line as the card.
    const y = Math.min((top + floor + bubble + 55 * scale) / 2, floor - 50 * scale);
    return {
      shortBack: beside,
      scene: { stage: { left: 0, top: 0, right: seam, bottom: height, edge: true }, x, y, scale },
      speech: {
        left: start + margin + 4,
        width: room - margin - 18,
        top,
        height: Math.max(90, y - 101 * scale - top),
      },
      card: {
        left: seam + across,
        right: insets.right + (rail && metrics?.verticalBarEdge === "right" ? 8 : 14),
        top: clear + 10,
        bottom: below + 14,
        fill: false,
        columns: false,
      },
    };
  }

  const columns = end - start >= 560;
  const under = fold ? fold.y + Math.max(fold.height, 8) : 0;
  const reply = 178 * grown;
  let bottom = keyboard > 0 ? keyboard + 6 : rail ? 6 : input.bottomClearance + 8;
  // Bent halfway, the keyboard can leave too little below the fold. The card then stands above it.
  if (bent && height - bottom - under < reply) bottom = height - bent.y + 6;
  const beneath = bottom < height - under ? under : 0;
  const usual = clamp(height * 0.48, 280, 340) * grown;
  const card = Math.min(
    keyboard > 0 || input.replying
      ? reply
      : beneath > 0
        ? Math.min(360 * grown, height - bottom - beneath)
        : usual,
    height - bottom - top - 160,
  );
  const edge = height - bottom - card;
  const scale = clamp(Math.min((end - start) / 236, (edge - top - 104 * grown) / 122), 0.55, 2.2);
  const x = start + (end - start) * 0.545;
  const y = edge - 15 * scale;
  return {
    shortBack: beside,
    scene: {
      stage: {
        left: 0,
        top: 0,
        right: width,
        bottom: Math.min(height, y + 62 * scale),
        edge: false,
      },
      x: Math.min(x, end - 88 * scale),
      y,
      scale,
    },
    speech: {
      left: start + margin,
      width: end - start - margin - 10,
      top,
      height: Math.max(90, y - 101 * scale - top),
    },
    card: {
      left: start + 6,
      right: insets.right + 6,
      top: input.reading ? Math.max(top, bent ? beneath : 0) : edge,
      bottom,
      fill: true,
      columns,
    },
  };
}
