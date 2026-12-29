import type {
  OrchestrationV2PlanStep,
  OrchestrationV2ThreadProjection,
} from "@t3tools/contracts/orchestrationV2";
import { HTML_RENDER_MAX_HEIGHT, type HtmlRenderReference } from "@t3tools/shared/htmlRender";
import { mediaMimeTypeFromExtension } from "@t3tools/shared/mediaPreview";
import type { ShownResult } from "@t3tools/shared/shownResult";
import { htmlRenderFromToolItem, shownResultFromToolItem } from "@t3tools/shared/toolOutput";

import { markdownImageSources } from "../../lib/markdownImageSources";

/** In switcher order, which is also how useful each is when several arrive in one run. */
const WORK_KINDS = ["result", "plan", "command"] as const;
export type WorkKind = (typeof WORK_KINDS)[number];

export type WorkResult =
  | { readonly kind: "render"; readonly id: string; readonly render: HtmlRenderReference }
  | { readonly kind: "media"; readonly id: string; readonly href: string }
  | {
      readonly kind: "file";
      readonly id: string;
      readonly title: string;
      readonly path: string;
    }
  | { readonly kind: "app"; readonly id: string; readonly title: string; readonly url: string };

export type WorkPlan =
  | { readonly kind: "steps"; readonly steps: readonly OrchestrationV2PlanStep[] }
  | { readonly kind: "proposal"; readonly markdown: string };

export interface WorkCommand {
  readonly title: string | null;
  readonly input: string;
  readonly output: string;
  readonly running: boolean;
}

export interface ThreadWork {
  readonly kinds: readonly WorkKind[];
  readonly best: WorkKind;
  /** Changes when a run brings something new to look at, and not while that thing updates. */
  readonly arrival: string;
  readonly result: WorkResult | null;
  readonly plan: WorkPlan | null;
  readonly command: WorkCommand | null;
}

type Projection = Pick<OrchestrationV2ThreadProjection, "runs" | "visibleTurnItems">;
type VisibleItem = OrchestrationV2ThreadProjection["visibleTurnItems"][number]["item"];

const SHOWN_OUTPUT_LENGTH = 4000;
const OPEN_RUN_STATUSES: ReadonlySet<string> = new Set([
  "preparing",
  "starting",
  "running",
  "waiting",
]);

function isShownMedia(href: string) {
  const path = href.split(/[?#]/, 1)[0]!;
  return (
    href.startsWith("data:image/") ||
    mediaMimeTypeFromExtension(path.slice(path.lastIndexOf(".")).toLowerCase()) !== null
  );
}

export function renderResult(render: HtmlRenderReference): WorkResult {
  return { kind: "render", id: render.attachmentId, render };
}

/** The item is part of the id, so choosing the same file again loads what it holds now. */
export function chosenResult(itemId: string, shown: ShownResult): WorkResult {
  switch (shown.kind) {
    case "file":
      return { kind: "file", id: `${itemId}:${shown.path}`, title: shown.title, path: shown.path };
    case "app":
      return { kind: "app", id: `${itemId}:${shown.url}`, title: shown.title, url: shown.url };
    case "render":
      return renderResult({
        attachmentId: shown.attachmentId,
        title: shown.title,
        height: HTML_RENDER_MAX_HEIGHT,
      });
  }
}

interface FoundResult {
  readonly result: WorkResult;
  readonly chosen: boolean;
}

function readResult(item: VisibleItem): FoundResult | null {
  if (item.type === "dynamic_tool" && item.status === "completed") {
    const shown = shownResultFromToolItem(item);
    if (shown) return { result: chosenResult(item.id, shown), chosen: true };
    const render = htmlRenderFromToolItem(item);
    return render ? { result: renderResult(render), chosen: false } : null;
  }
  if (item.type !== "assistant_message" || item.streaming) return null;
  const href = markdownImageSources(item.text).findLast(isShownMedia);
  return href === undefined
    ? null
    : { result: { kind: "media", id: `${item.id}:${href}`, href }, chosen: false };
}

// Streaming replaces the projection many times a second, and most of its items stay the same.
const itemResults = new WeakMap<VisibleItem, FoundResult | null>();

function resultOf(item: VisibleItem): FoundResult | null {
  let found = itemResults.get(item);
  if (found === undefined) {
    found = readResult(item);
    itemResults.set(item, found);
  }
  return found;
}

/**
 * The agent's newest choice, else the newest page or picture. A page published in a later run was
 * also put up on purpose, so it takes over from an older choice. A picture in a message does not.
 */
function findResult(items: Projection["visibleTurnItems"]) {
  let automatic: { readonly result: WorkResult; readonly runId: string | null } | null = null;
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const { item } = items[index]!;
    const found = resultOf(item);
    if (found === null) continue;
    if (!found.chosen) {
      automatic ??= { result: found.result, runId: item.runId };
      continue;
    }
    return automatic?.result.kind === "render" && automatic.runId !== item.runId
      ? automatic
      : { result: published(items, found.result), runId: item.runId };
  }
  return automatic;
}

/** A chosen page names only its attachment. The call that published it measured its height. */
function published(items: Projection["visibleTurnItems"], result: WorkResult) {
  if (result.kind !== "render") return result;
  for (const { item } of items) {
    const found = resultOf(item);
    if (found !== null && !found.chosen && found.result.id === result.id) return found.result;
  }
  return result;
}

function planOf(item: VisibleItem): WorkPlan | null {
  if (item.type === "todo_list" && item.steps.length > 0)
    return { kind: "steps", steps: item.steps };
  if (item.type === "proposed_plan" && item.markdown.trim())
    return { kind: "proposal", markdown: item.markdown };
  return null;
}

export function deriveThreadWork(projection: Projection): ThreadWork | null {
  const items = projection.visibleTurnItems;
  const runOrder = new Map(projection.runs.map((run, index) => [run.id as string, index]));
  const lastRun = projection.runs.at(-1);
  const openRunId = lastRun && OPEN_RUN_STATUSES.has(lastRun.status) ? lastRun.id : null;

  const foundIn: Partial<Record<WorkKind, string | null>> = {};
  const found = findResult(items);
  if (found) foundIn.result = found.runId;
  let plan: WorkPlan | null = null;
  let command: WorkCommand | null = null;
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const { item } = items[index]!;
    if (plan === null && (plan = planOf(item)) !== null) foundIn.plan = item.runId;
    if (openRunId === null || item.runId !== openRunId) {
      if (plan !== null) break;
      continue;
    }
    if (command === null && item.type === "command_execution") {
      // A waiting run is asking whether to start the command, so there is nothing to watch yet.
      const running = item.status === "running" && lastRun?.status !== "waiting";
      if (running || item.output) {
        command = {
          title: item.description ?? null,
          input: item.input,
          output: (item.output ?? "").slice(-SHOWN_OUTPUT_LENGTH),
          running,
        };
        foundIn.command = item.runId;
      }
    }
  }

  const kinds = WORK_KINDS.filter((kind) => foundIn[kind] !== undefined);
  if (kinds.length === 0) return null;
  const orderOf = (kind: WorkKind) => runOrder.get(foundIn[kind] ?? "") ?? -1;
  const newest = Math.max(...kinds.map(orderOf));
  const best = kinds.find((kind) => orderOf(kind) === newest)!;
  return {
    kinds,
    best,
    arrival: [foundIn[best], best, best === "result" ? found?.result.id : null].join(":"),
    result: found?.result ?? null,
    plan,
    command,
  };
}

/** What the reader turned the page to. It outlives the page, so folding and unfolding returns here. */
export interface WorkPick {
  readonly kind: WorkKind;
  readonly arrival: string;
  /** An earlier result than the newest one. */
  readonly result?: WorkResult;
  /** Counts results asked for in the chat, so the scientist presents each one. */
  readonly request: number;
}

/** A pick holds until a run brings something new. */
export function shownWork(work: ThreadWork, pick: WorkPick | null) {
  const held = pick?.arrival === work.arrival && work.kinds.includes(pick.kind) ? pick : null;
  return { kind: held?.kind ?? work.best, pick: held };
}
