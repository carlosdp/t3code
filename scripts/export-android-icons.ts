#!/usr/bin/env node

// Android masks a 72dp safe area inside 108dp; full-bleed Operator artwork and a monochrome mark avoid double silhouettes/cropping.

import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import sharp from "sharp";

type IconVariant = "dev" | "nightly" | "prod";

const ADAPTIVE_CANVAS = 432;
const SPLASH_CANVAS = 1152;
const NOTIFICATION_CANVAS = 96;
const MARK_FRACTION = 0.48;
const SVG_DENSITY = 300;
const OUTPUT_DIRECTORY = "apps/mobile/assets";

const OPERATOR_MARK_PATH =
  "M26 4H74A22 22 0 0 1 96 26V74A22 22 0 0 1 74 96H26A22 22 0 0 1 4 74V26A22 22 0 0 1 26 4Z" +
  "M31 15H69A18 18 0 0 1 87 33V43A18 18 0 0 1 69 61H31A18 18 0 0 1 13 43V33A18 18 0 0 1 31 15Z" +
  "M38 26A6 6 0 0 1 44 32V44A6 6 0 0 1 32 44V32A6 6 0 0 1 38 26Z" +
  "M62 26A6 6 0 0 1 68 32V44A6 6 0 0 1 56 44V32A6 6 0 0 1 62 26Z" +
  "M23.5 70H35.5A7.5 7.5 0 0 1 43 77.5A7.5 7.5 0 0 1 35.5 85H23.5A7.5 7.5 0 0 1 16 77.5A7.5 7.5 0 0 1 23.5 70Z" +
  "M54 70A3 3 0 0 1 57 73V82A3 3 0 0 1 51 82V73A3 3 0 0 1 54 70Z" +
  "M64 70A3 3 0 0 1 67 73V82A3 3 0 0 1 61 82V73A3 3 0 0 1 64 70Z" +
  "M74 70A3 3 0 0 1 77 73V82A3 3 0 0 1 71 82V73A3 3 0 0 1 74 70Z" +
  "M84 70A3 3 0 0 1 87 73V82A3 3 0 0 1 81 82V73A3 3 0 0 1 84 70Z";

export class AndroidIconRenderError extends Schema.TaggedError<AndroidIconRenderError>()(
  "AndroidIconRenderError",
  { layer: Schema.String, cause: Schema.Defect() },
) {}

const renderMark = (layer: string, size: number, fraction: number) => {
  const scale = (size * fraction) / 100;
  const offset = (size - 100 * scale) / 2;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" fill="none"><g transform="translate(${offset.toFixed(3)} ${offset.toFixed(3)}) scale(${scale.toFixed(4)})"><path d="${OPERATOR_MARK_PATH}" fill="#FFFFFF" fill-rule="evenodd"/></g></svg>`;
  return Effect.tryPromise({
    try: () =>
      sharp(Buffer.from(svg), { density: SVG_DENSITY }).resize(size, size).png().toBuffer(),
    catch: (cause) => new AndroidIconRenderError({ layer, cause }),
  });
};

const VARIANT_BG_HEX: Record<IconVariant, { readonly top: string; readonly bottom: string }> = {
  prod: { top: "#FFF275", bottom: "#F19502" },
  dev: { top: "#78CCFF", bottom: "#0E49B5" },
  nightly: { top: "#8E7CFF", bottom: "#251387" },
};

const renderOperatorArtwork = Effect.fn("androidIcons.renderOperatorArtwork")(function* (
  repositoryRoot: string,
  variant: IconVariant,
  size: number,
  insetFraction: number,
) {
  const path = yield* Path.Path;
  const sourcePath = path.join(
    repositoryRoot,
    "assets",
    variant,
    "app-icon.icon",
    "Assets",
    "operator.png",
  );
  return yield* Effect.tryPromise({
    try: async () => {
      if (insetFraction >= 1) {
        return await sharp(sourcePath).resize(size, size).png().toBuffer();
      }
      const colors = VARIANT_BG_HEX[variant];
      const bgSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}"><defs><linearGradient id="g" x2="0" y2="1"><stop offset="0" stop-color="${colors.top}"/><stop offset="1" stop-color="${colors.bottom}"/></linearGradient></defs><rect width="${size}" height="${size}" fill="url(#g)"/></svg>`;
      const innerSize = Math.round(size * insetFraction);
      const pad = Math.round((size - innerSize) / 2);
      const maskSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${innerSize}" height="${innerSize}" viewBox="0 0 ${innerSize} ${innerSize}"><rect width="${innerSize}" height="${innerSize}" rx="${Math.round(innerSize * 0.22)}" fill="#FFFFFF"/></svg>`;
      const inner = await sharp(sourcePath)
        .resize(innerSize, innerSize)
        .composite([{ input: Buffer.from(maskSvg), blend: "dest-in" }])
        .png()
        .toBuffer();
      return await sharp(Buffer.from(bgSvg))
        .composite([{ input: inner, left: pad, top: pad }])
        .png()
        .toBuffer();
    },
    catch: (cause) => new AndroidIconRenderError({ layer: `${variant}-operator`, cause }),
  });
});

const exportAndroidIcons = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const repositoryRoot = path.resolve(import.meta.dirname, "..");
  const mark = yield* renderMark("android-mark", ADAPTIVE_CANVAS, MARK_FRACTION);
  const notification = yield* renderMark("android-notification", NOTIFICATION_CANVAS, 0.88);
  const outputs = [
    [
      "android-icon-foreground.png",
      yield* renderOperatorArtwork(repositoryRoot, "prod", ADAPTIVE_CANVAS, 0.68),
    ],
    ["android-icon-mark.png", mark],
    ["android-notification-icon.png", notification],
    [
      "android-icon-background-dev.png",
      yield* renderOperatorArtwork(repositoryRoot, "dev", ADAPTIVE_CANVAS, 0.68),
    ],
    [
      "android-icon-background-nightly.png",
      yield* renderOperatorArtwork(repositoryRoot, "nightly", ADAPTIVE_CANVAS, 0.68),
    ],
    [
      "android-splash-icon-dev.png",
      yield* renderOperatorArtwork(repositoryRoot, "dev", SPLASH_CANVAS, 1),
    ],
    [
      "android-splash-icon-nightly.png",
      yield* renderOperatorArtwork(repositoryRoot, "nightly", SPLASH_CANVAS, 1),
    ],
    [
      "android-splash-icon-prod.png",
      yield* renderOperatorArtwork(repositoryRoot, "prod", SPLASH_CANVAS, 1),
    ],
  ] as const;
  for (const [name, contents] of outputs) {
    yield* fs.writeFile(path.join(repositoryRoot, OUTPUT_DIRECTORY, name), contents);
    yield* Console.log(`wrote ${OUTPUT_DIRECTORY}/${name}`);
  }
});

if (import.meta.main) {
  exportAndroidIcons.pipe(Effect.provide(NodeServices.layer), NodeRuntime.runMain);
}
