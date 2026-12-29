import type { RuntimeRequestId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";
import { quoteGitPatchPath } from "@t3tools/shared/gitPatchPath";
import { createTwoFilesPatch } from "diff";

import type { MessageResolver } from "../../i18n/messages";
import { buildReviewParsedDiff } from "../review/reviewModel";

type VisibleItems = OrchestrationV2ThreadProjection["visibleTurnItems"];
type FileChange = Extract<VisibleItems[number]["item"], { type: "file_change" }>;

/** The edit a file approval is about. Agents report both under one tool call. */
export function requestedChange(items: VisibleItems, requestId: RuntimeRequestId | null) {
  const call = items.findLast(
    ({ item }) => item.type === "approval_request" && item.requestId === requestId,
  )?.item.nativeItemRef?.nativeId;
  if (!call) return null;
  return (
    items.findLast(
      ({ item }) => item.type === "file_change" && item.nativeItemRef?.nativeId === call,
    ) ?? null
  );
}

const TRUNCATED = "\n… output truncated for transport";

/** Every line is on screen at once, unlike in the review's virtual list. */
const MAX_LINES = 800;

/** An edit's files with their changed lines, or null when the agent has not sent them. */
export function changedFiles(change: FileChange, resolve: MessageResolver) {
  const { fileName, changes } = change;
  const recorded = [change.diffStr, change.oldStr, change.newStr];
  const [diffStr, oldStr, newStr] = recorded.map((text) =>
    text?.endsWith(TRUNCATED) ? text.slice(0, -TRUNCATED.length) : text,
  );
  let patch = diffStr;
  if (diffStr?.startsWith("@@ ")) {
    // Codex sends a single file's hunks without a header.
    const from = quoteGitPatchPath(`a/${changes?.[0]?.oldPath ?? fileName}`);
    const to = quoteGitPatchPath(`b/${changes?.[0]?.path ?? fileName}`);
    patch = `diff --git ${from} ${to}\n--- ${from}\n+++ ${to}\n${diffStr}`;
  } else if (!diffStr?.trim() && (oldStr !== undefined || newStr !== undefined)) {
    patch = createTwoFilesPatch(fileName, fileName, oldStr ?? "", newStr ?? "", "", "", {
      context: 3,
      maxEditLength: 1000,
    });
  }
  const parsed = buildReviewParsedDiff(patch, `desk:${change.id}`, resolve);
  if (parsed.kind !== "files" || !parsed.files.some(({ rows }) => rows.length > 0)) return null;
  let room = MAX_LINES;
  const files = parsed.files.map((file) => {
    const rows = file.rows.slice(0, Math.max(0, room));
    room -= file.rows.length;
    return { file, rows };
  });
  return { files, truncated: room < 0 || recorded.some((text) => text?.endsWith(TRUNCATED)) };
}
