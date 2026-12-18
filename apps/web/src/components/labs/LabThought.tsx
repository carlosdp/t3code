import { useAtomValue } from "@effect/atom-react";
import type {
  EnvironmentThreadShell,
  EnvironmentThreadStructure,
} from "@t3tools/client-runtime/state/shell";
import { resolveThreadListRowStatus } from "@t3tools/client-runtime/state/thread-status";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { useGT } from "gt-react";
import { AlertCircleIcon, CheckIcon, EllipsisIcon } from "lucide-react";
import { useLabCaption } from "./useLabCaption";

import { cn } from "~/lib/utils";
import { environmentThreadDetails, environmentThreadShells } from "~/state/threads";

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

function selectLabStatus(shell: EnvironmentThreadShell | null): LabStatus {
  const status = shell && resolveThreadListRowStatus(shell);
  if (status === "working" || status === "preparing" || status === "waiting") return "working";
  if (status === "approval" || status === "limited" || status === "failed") return status;
  if (status === "input" || status === "action" || status === "request") return "attention";
  return status === "ready" && shell?.latestRun?.status === "completed" ? "done" : "idle";
}

function formatThoughtText(raw: string): string | undefined {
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
  const Icon = attention ? AlertCircleIcon : done ? CheckIcon : EllipsisIcon;

  return (
    <div className="relative mx-auto w-fit max-w-full rounded-3xl bg-(--honey-thought) px-4 py-3 text-center text-sm leading-snug font-semibold text-(--honey-ink) shadow-md shadow-black/10">
      <span className="line-clamp-4 wrap-anywhere">{phrase}</span>
      <span
        aria-hidden
        className="absolute -bottom-1 left-1/2 size-3 -translate-x-1/2 rotate-45 rounded-xs bg-inherit"
      />
      <span
        aria-hidden
        className={cn(
          "absolute -top-1 -left-1 flex size-6 items-center justify-center rounded-full border-2 border-(--honey-thought) text-white transition-colors duration-200 ease-out motion-reduce:transition-none",
          attention ? "bg-(--honey-alert)" : done ? "bg-(--honey-check)" : "bg-(--honey-working)",
        )}
      >
        <Icon className="size-3.5" strokeWidth={3} />
      </span>
    </div>
  );
}
