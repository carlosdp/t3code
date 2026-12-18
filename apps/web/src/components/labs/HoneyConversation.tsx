import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { use, useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";
import { BackgroundThreadContext, HiddenThreadContext } from "../chat/backgroundThread";
import { LabAnchor } from "./DesktopLab";
import { LabThought, labPose, useLabStatus } from "./LabThought";
import "./honey.css";

type PaneLayout = "collapsed" | "compact" | "hero" | "full";

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";
const HERO_MIN_WIDTH = 640;
const HERO_MIN_HEIGHT = 200;
const THOUGHT_MIN_HEIGHT = 360;
const INITIAL_PANE_LAYOUT: PaneLayout =
  typeof ResizeObserver === "undefined" ? "full" : "collapsed";

function resolvePaneLayout(width: number, height: number): PaneLayout {
  if (width <= 0 || height <= 0) return "collapsed";
  if (width < HERO_MIN_WIDTH || height < HERO_MIN_HEIGHT) return "compact";
  return height < THOUGHT_MIN_HEIGHT ? "hero" : "full";
}

export function HoneyConversation({
  threadRef,
  children,
}: {
  threadRef: ScopedThreadRef | null;
  children: ReactNode;
}) {
  const background = use(BackgroundThreadContext);
  const hidden = use(HiddenThreadContext);
  const root = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const displayedKey = useRef<string | null>(null);
  const [layout, setLayout] = useState<PaneLayout>(INITIAL_PANE_LAYOUT);

  const threadKey = threadRef ? scopedThreadKey(threadRef) : null;
  const active = threadKey !== null && !background && !hidden;
  const paneLayout = active ? layout : INITIAL_PANE_LAYOUT;
  const visible = active && paneLayout !== "collapsed";

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Track discrete container breakpoints before paint so hidden or narrow panels skip agent subscriptions without reading layout.
  useLayoutEffect(() => {
    const element = root.current;
    if (!active || !element) return;
    return observeResize(element, (entries) => {
      const entry = entries.at(-1);
      if (!entry) return;
      const box = entry.contentBoxSize?.[0];
      const width = box ? box.inlineSize : entry.contentRect.width;
      const height = box ? box.blockSize : entry.contentRect.height;
      setLayout(resolvePaneLayout(width, height));
    });
  }, [active]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Animate the existing panel once per visible thread switch without remounting its editor or scroll container.
  useLayoutEffect(() => {
    const element = panel.current;
    if (!element || !visible || element.ownerDocument.hidden || displayedKey.current === threadKey)
      return;
    displayedKey.current = threadKey;
    const motion = element.ownerDocument.defaultView?.matchMedia(REDUCED_MOTION_QUERY);
    if (motion?.matches) return;
    const entrance = element.animate(
      [
        { opacity: 0.86, translate: "10px 0" },
        { opacity: 1, translate: "0 0" },
      ],
      { duration: 220, easing: "cubic-bezier(0.2, 0.8, 0.25, 1)" },
    );
    const cancel = () => entrance.cancel();
    motion?.addEventListener("change", cancel, { once: true });
    return () => {
      motion?.removeEventListener("change", cancel);
      cancel();
    };
  }, [visible, threadKey]);

  const showHero = threadRef !== null && active && (paneLayout === "hero" || paneLayout === "full");

  return (
    <div
      ref={root}
      data-honey-conversation={threadKey !== null ? "" : undefined}
      className={cn(
        "relative flex min-h-0 min-w-0 flex-1",
        threadKey !== null && "[container:honey_/_size]",
      )}
    >
      {threadKey !== null && (
        <div className="pointer-events-none hidden h-full w-(--honey-lane) shrink-0 flex-col items-center justify-end gap-3 pb-(--honey-floor) contain-size contain-layout contain-style [@container_honey_(width>=640px)_and_(height>=200px)]:flex">
          {showHero && (
            <ConversationAgent
              threadRef={threadRef}
              threadKey={threadKey}
              showThought={paneLayout === "full"}
            />
          )}
        </div>
      )}
      <div
        ref={panel}
        data-honey-paper={threadKey !== null ? "" : undefined}
        className={
          threadKey !== null
            ? "relative mx-2 mt-2 mb-3 flex min-h-0 min-w-0 flex-1 rounded-2xl border-2 bg-background text-foreground @min-[640px]/honey:mr-4 @min-[640px]/honey:mt-3 @min-[640px]/honey:mb-5 @min-[640px]/honey:rounded-4xl"
            : "contents"
        }
      >
        {threadKey !== null && (
          <span
            aria-hidden
            className="pointer-events-none absolute -left-3 bottom-[calc(var(--honey-floor)+var(--honey-size)*0.58-2rem)] hidden size-6 rotate-45 rounded-md bg-background [@container_honey_(width>=640px)_and_(height>=200px)]:block"
          />
        )}
        <div
          className={
            threadKey !== null
              ? "flex min-h-0 min-w-0 flex-1 overflow-clip rounded-[inherit]"
              : "contents"
          }
        >
          {children}
        </div>
      </div>
    </div>
  );
}

function ConversationAgent({
  threadRef,
  threadKey,
  showThought,
}: {
  threadRef: ScopedThreadRef;
  threadKey: string;
  showThought: boolean;
}) {
  const status = useLabStatus(threadRef);
  return (
    <>
      {showThought && (
        <div
          key={threadKey}
          data-honey-thought=""
          className="mx-2 w-[calc(100%-1.25rem)] max-w-44 [@container_honey_(height<360px)]:hidden"
        >
          {status !== "idle" && <LabThought threadRef={threadRef} status={status} />}
        </div>
      )}
      <LabAnchor
        threadRef={threadRef}
        role="hero"
        state={labPose(status)}
        className="relative block size-(--honey-size) shrink-0"
      />
    </>
  );
}
