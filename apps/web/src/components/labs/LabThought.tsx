import { useAtomValue } from "@effect/atom-react";
import type {
  EnvironmentThreadShell,
  EnvironmentThreadStructure,
} from "@t3tools/client-runtime/state/shell";
import { resolveThreadListRowStatus } from "@t3tools/client-runtime/state/thread-status";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ReactNode } from "react";
import * as Atom from "effect/reactivity/Atom";
import { part, plural, useGT } from "gt-react";
import { AlertCircleIcon, CheckIcon, EllipsisIcon } from "lucide-react";

import { cn } from "~/lib/utils";
import { environmentThreadDetails, environmentThreadShells } from "~/state/threads";
import { textDirection } from "~/textDirection";
import type { CrewMember } from "./crew.logic";
import { useLabCaption } from "./useLabCaption";

type LabStatus = "working" | "attention" | "approval" | "limited" | "failed" | "done" | "idle";
type ThreadMessages = EnvironmentThreadStructure["projection"]["messages"];

const MARKDOWN_LINK_RE = /\[([^\]]+)\]\([^)]+\)/g;
const MARKDOWN_PREFIX_RE = /^(?:#+|[-*>])\s+/gm;
const MARKDOWN_EMPHASIS_RE = /\*\*|`/g;
const THOUGHT_BREAK_RE = /\n|(?<=[.!?])\s/;

const EMPTY_THREAD_ATOM = Atom.make<EnvironmentThreadStructure | null>(null).pipe(
  Atom.withLabel("labs-thread:empty"),
);

const thoughtByMessages = new WeakMap<ThreadMessages, string | undefined>();
const thoughtByMessage = new WeakMap<ThreadMessages[number], string | undefined>();

export function selectLabStatus(shell: EnvironmentThreadShell | null): LabStatus {
  const status = shell && resolveThreadListRowStatus(shell);
  if (status === "working" || status === "preparing" || status === "waiting") return "working";
  if (status === "approval" || status === "limited" || status === "failed") return status;
  if (status === "input" || status === "action" || status === "request") return "attention";
  return status === "ready" && shell?.latestRun?.status === "completed" ? "done" : "idle";
}

export function formatThoughtText(raw: string): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw
    .slice(0, 420)
    .replace(MARKDOWN_LINK_RE, "$1")
    .replace(MARKDOWN_PREFIX_RE, "")
    .replace(MARKDOWN_EMPHASIS_RE, "")
    .trim();
  if (!cleaned) return undefined;
  return cleaned.split(THOUGHT_BREAK_RE, 1)[0] || undefined;
}

function selectThoughtText(thread: EnvironmentThreadStructure | null): string | undefined {
  const messages = thread?.projection.messages;
  if (!messages || messages.length === 0) return undefined;
  if (thoughtByMessages.has(messages)) return thoughtByMessages.get(messages);
  let text: string | undefined;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const entry = messages[index];
    if (!entry) continue;
    if (entry.role === "assistant") {
      if (thoughtByMessage.has(entry)) {
        text = thoughtByMessage.get(entry);
      } else {
        text = formatThoughtText(entry.text);
        thoughtByMessage.set(entry, text);
      }
      break;
    }
    if (entry.role === "user") break;
  }
  thoughtByMessages.set(messages, text);
  return text;
}

export function useLabStatus(threadRef: ScopedThreadRef): LabStatus {
  return useAtomValue(environmentThreadShells.quietThreadShellAtom(threadRef), selectLabStatus);
}

export function labPose(status: LabStatus) {
  return status === "approval" || status === "limited" || status === "failed"
    ? "attention"
    : status;
}

export function LabThought({
  threadRef,
  status,
}: {
  threadRef: ScopedThreadRef;
  status: Exclude<LabStatus, "idle">;
}) {
  const gt = useGT();
  const done = status === "done";
  const attention = labPose(status) === "attention";
  const { summary, showExcerpt } = useLabCaption(
    threadRef,
    status === "limited" || status === "failed"
      ? null
      : attention
        ? "attention"
        : done
          ? "done"
          : "working",
  );
  const text = useAtomValue(
    !attention && showExcerpt
      ? environmentThreadDetails.quietThreadAtom(threadRef)
      : EMPTY_THREAD_ATOM,
    selectThoughtText,
  );
  const phrase =
    status === "limited"
      ? gt({ context: "thread status: usage limited" })`Limited`
      : status === "failed"
        ? gt({ context: "thread status" })`Failed`
        : summary ||
          text ||
          (status === "approval"
            ? gt`Needs approval`
            : attention
              ? gt`Needs input`
              : done
                ? gt`Done`
                : gt`Working…`);
  return (
    <LabBubble tone={attention ? "attention" : done ? "done" : "working"}>
      <span className="line-clamp-4 wrap-anywhere">{phrase}</span>
    </LabBubble>
  );
}

/** What a helper says as it hands its work over, for itself and whoever leaves with it. */
export function LabResult({
  helper,
  others,
  side,
}: {
  helper: CrewMember;
  others: number;
  side: "left" | "right";
}) {
  const gt = useGT();
  const title = helper.title ?? gt`Subagent`;
  const result = helper.result ?? gt`Done`;
  return (
    <LabBubble tone="done" from={side}>
      <span dir={textDirection(title)} className="line-clamp-2 text-xs font-medium opacity-75">
        {title}
      </span>
      <span dir={textDirection(result)} className="line-clamp-3 wrap-anywhere">
        {result}
      </span>
      {others > 0 && (
        <span className="mt-1 block text-xs font-medium opacity-75">
          {gt`${plural(
            { count: others },
            {
              one: part`${{ count: others }} more finished`,
              other: part`${{ count: others }} more finished`,
            },
          )}`}
        </span>
      )}
    </LabBubble>
  );
}

function LabBubble({
  tone,
  from = "center",
  children,
}: {
  tone: "attention" | "done" | "working";
  from?: "left" | "center" | "right";
  children: ReactNode;
}) {
  const Icon = tone === "attention" ? AlertCircleIcon : tone === "done" ? CheckIcon : EllipsisIcon;
  return (
    <div className="relative mx-auto w-fit max-w-full rounded-3xl bg-(--honey-thought) px-4 py-3 text-center text-sm leading-snug font-semibold text-(--honey-ink) shadow-md shadow-black/10">
      {children}
      <span
        aria-hidden
        className={cn(
          "absolute -bottom-1 size-3 rotate-45 rounded-xs bg-inherit",
          from === "center" ? "left-1/2 -translate-x-1/2" : from === "left" ? "left-5" : "right-5",
        )}
      />
      <span
        aria-hidden
        className={cn(
          "absolute -top-1 -left-1 flex size-6 items-center justify-center rounded-full border-2 border-(--honey-thought) text-white transition-colors duration-200 ease-out motion-reduce:transition-none",
          tone === "attention"
            ? "bg-(--honey-alert)"
            : tone === "done"
              ? "bg-(--honey-check)"
              : "bg-(--honey-working)",
        )}
      >
        <Icon className="size-3.5" strokeWidth={3} />
      </span>
    </div>
  );
}
