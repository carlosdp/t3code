import { expect, it, vi } from "vite-plus/test";

const native = vi.hoisted(() => ({ saveToMediaLibrary: vi.fn(async () => {}) }));
const platform = vi.hoisted(() => ({ OS: "android" as "android" | "ios", Version: 34 }));

vi.mock("expo", () => ({ requireNativeModule: () => native }));
vi.mock("react-native", () => ({ Platform: platform }));

import { mediaLibraryKind, saveToMediaLibrary } from "./saveToMediaLibrary";

it("hands the native module a lowercase MIME type, which picks the gallery folder", async () => {
  expect(mediaLibraryKind("Video/MP4")).toBe("video");
  expect(mediaLibraryKind("image/*")).toBeNull();

  await saveToMediaLibrary("file:///cache/clip.mp4", "Video/MP4; codecs=avc1", "clip.mp4");

  expect(native.saveToMediaLibrary).toHaveBeenCalledWith(
    "file:///cache/clip.mp4",
    "video/mp4",
    "clip.mp4",
  );
});

it("accepts extensionless and additional image MIME types on iOS", async () => {
  vi.resetModules();
  platform.OS = "ios";
  const iosModule = await import("./saveToMediaLibrary");

  expect(iosModule.mediaLibraryKind("image/*")).toBe("image");
  expect(iosModule.mediaLibraryKind("image/webp")).toBe("image");
  expect(iosModule.mediaLibraryKind("image/avif")).toBe("image");
  expect(iosModule.mediaLibraryKind("video/mp4")).toBe("video");
  expect(iosModule.mediaLibraryKind("video/quicktime")).toBe("video");
  expect(iosModule.mediaLibraryKind("video/webm")).toBeNull();
});
