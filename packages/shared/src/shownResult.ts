import { filePreviewKind, type FilePreviewKind } from "./filePreview.ts";
import { HTML_RENDER_MAX_TITLE_LENGTH } from "./htmlRender.ts";
import { isLoopbackHost } from "./preview.ts";

export const SHOW_RESULT_TOOL_NAME = "show_result";
export const SHOW_RESULT_MAX_TARGET_LENGTH = 4096;
const MAX_ATTACHMENT_ID_LENGTH = 256;

/**
 * What an agent chose to show as its result. It names the thing and grants nothing: each client
 * opens it through its own connection, with its own access.
 */
export type ShownResult =
  | { readonly kind: "file"; readonly title: string; readonly path: string }
  | { readonly kind: "app"; readonly title: string; readonly url: string }
  /** A page `html_render` already published in the same thread. */
  | { readonly kind: "render"; readonly title: string; readonly attachmentId: string };

const SHOWN_FILE_KINDS = [
  "image",
  "video",
  "pdf",
  "html",
  "markdown",
] as const satisfies ReadonlyArray<FilePreviewKind>;
export type ShownFileKind = (typeof SHOWN_FILE_KINDS)[number];

/** Null for files that no client shows as a finished thing, such as source code. */
export function shownFileKind(path: string): ShownFileKind | null {
  const kind = filePreviewKind({ name: path });
  return SHOWN_FILE_KINDS.find((candidate) => candidate === kind) ?? null;
}

/** The address a tunnel can reach on the environment, or null for anything beyond its loopback. */
export function shownAppUrl(value: string): string | null {
  try {
    const url = new URL(/^https?:\/\//i.test(value) ? value : `http://${value}`);
    // The unspecified address would name the viewing device's own interfaces.
    if (url.hostname === "0.0.0.0" || url.hostname === "[::]") url.hostname = "localhost";
    return isLoopbackHost(url.hostname) && url.username === "" && url.password === ""
      ? url.href
      : null;
  } catch {
    return null;
  }
}

function boundedText(value: unknown, maxLength: number): string | undefined {
  return typeof value === "string" && value.trim() !== "" && value.length <= maxLength
    ? value
    : undefined;
}

export function readShownResult(value: unknown): ShownResult | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const entry = value as Record<string, unknown>;
  const title = boundedText(entry.title, HTML_RENDER_MAX_TITLE_LENGTH);
  if (title === undefined) return undefined;
  if (entry.kind === "file") {
    const path = boundedText(entry.path, SHOW_RESULT_MAX_TARGET_LENGTH);
    return path === undefined || shownFileKind(path) === null
      ? undefined
      : { kind: "file", title, path };
  }
  if (entry.kind === "app") {
    const url = shownAppUrl(boundedText(entry.url, SHOW_RESULT_MAX_TARGET_LENGTH) ?? "");
    return url === null ? undefined : { kind: "app", title, url };
  }
  if (entry.kind === "render") {
    const attachmentId = boundedText(entry.attachmentId, MAX_ATTACHMENT_ID_LENGTH);
    return attachmentId === undefined ? undefined : { kind: "render", title, attachmentId };
  }
  return undefined;
}
