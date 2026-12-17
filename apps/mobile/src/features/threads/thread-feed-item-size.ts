import { THREAD_WORK_ROW_MIN_HEIGHT } from "../../lib/layout";
import type { ThreadFeedEntry } from "@t3tools/client-runtime/work-log/thread-feed";

// Content-driven rows must be measured by LegendList: returning a fixed size
// makes the list skip native measurement entirely.
export const TURN_FOLD_MIN_HEIGHT = Math.max(38.5, THREAD_WORK_ROW_MIN_HEIGHT);
const WORK_GROUP_TOGGLE_HEIGHT = THREAD_WORK_ROW_MIN_HEIGHT;

export function resolveThreadFeedFixedItemSize(
  entryType: ThreadFeedEntry["type"],
): number | undefined {
  switch (entryType) {
    case "run-fold":
      return TURN_FOLD_MIN_HEIGHT + 3.5; // mb-1 below the fold button
    case "work-toggle":
      return WORK_GROUP_TOGGLE_HEIGHT;
    case "activity-group":
    case "message":
      return undefined;
  }
}
