import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { useNavigate } from "@tanstack/react-router";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { T } from "gt-react";
import { use, useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";
import { buildThreadRouteParams } from "../../threadRoutes";
import { BackgroundThreadContext, HiddenThreadContext } from "../chat/backgroundThread";
import { LabAnchor } from "./DesktopLab";
import {
  LabCrewLane,
  LabCrewStrip,
  resolveLaneRoom,
  resolveStripRoom,
  useHandOvers,
} from "./LabCrew";
import { crewRoomAtom, labCrewAtom } from "./crew";
import { LabResult, LabThought, labPose, useLabStatus } from "./LabThought";
import "./honey.css";

type PaneLayout = "collapsed" | "compact" | "stacked" | "hero" | "full";

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";
const HERO_MIN_WIDTH = 640;
const HERO_MIN_HEIGHT = 200;
const THOUGHT_MIN_HEIGHT = 360;
const STRIP_MIN_HEIGHT = 420;
const INITIAL_PANE_LAYOUT: PaneLayout =
  typeof ResizeObserver === "undefined" ? "full" : "collapsed";

function resolveCrewRoom(width: number, height: number) {
  if (width >= HERO_MIN_WIDTH && height >= THOUGHT_MIN_HEIGHT) {
    return resolveLaneRoom(width, height);
  }
  return width < HERO_MIN_WIDTH && height >= STRIP_MIN_HEIGHT ? resolveStripRoom(width) : "0x0x0";
}

function resolvePaneLayout(width: number, height: number): PaneLayout {
  if (width <= 0 || height <= 0) return "collapsed";
  if (width < HERO_MIN_WIDTH) return width >= 300 && height >= 460 ? "stacked" : "compact";
  if (height < HERO_MIN_HEIGHT) return "compact";
  return height < THOUGHT_MIN_HEIGHT ? "hero" : "full";
}

export function HoneyConversation({
  threadRef,
  hiring,
  children,
}: {
  threadRef: ScopedThreadRef | null;
  hiring: boolean;
  children: ReactNode;
}) {
  const background = use(BackgroundThreadContext);
  const hidden = use(HiddenThreadContext);
  const root = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const displayedKey = useRef<string | null>(null);
  const [layout, setLayout] = useState<PaneLayout>(INITIAL_PANE_LAYOUT);
  const setCrewRoom = useAtomSet(crewRoomAtom);
  const navigate = useNavigate();
  // The open conversation changes places with its helper, so this never opens a side panel.
  const openThread = (ref: ScopedThreadRef) => {
    void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(ref) });
  };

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
      setCrewRoom(resolveCrewRoom(width, height));
    });
  }, [active, setCrewRoom]);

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

  const stacked = hiring && paneLayout === "stacked";
  const showHero = active && (stacked || paneLayout === "hero" || paneLayout === "full");

  return (
    <div
      ref={root}
      data-honey-conversation={threadKey !== null ? "" : undefined}
      data-honey-hiring={hiring || undefined}
      className={cn(
        "relative flex min-h-0 min-w-0 flex-1",
        threadKey !== null && "[container:honey_/_size]",
        hiring && "justify-center",
        stacked && "flex-col",
        "has-data-lab-crew-strip:flex-col",
      )}
    >
      {threadKey !== null && (
        <div
          className={cn(
            "pointer-events-none hidden h-full w-(--honey-lane) shrink-0 flex-col items-center gap-3 contain-size contain-layout contain-style [@container_honey_(width>=640px)_and_(height>=200px)]:flex",
            hiring ? "justify-center" : "justify-end pb-(--honey-floor)",
            stacked && "flex h-28 w-full flex-row-reverse gap-0",
          )}
        >
          {showHero &&
            threadRef &&
            (hiring ? (
              <>
                {(paneLayout === "full" || stacked) && (
                  <div
                    className={cn(
                      "relative mx-4 max-w-48 rounded-3xl bg-(--honey-thought) px-5 py-3 text-center text-base font-semibold text-balance text-(--honey-ink) shadow-md shadow-black/10",
                      stacked && "mx-2 px-3 text-sm",
                    )}
                  >
                    <T>What should we work on?</T>
                    <span
                      aria-hidden
                      className={cn(
                        "absolute size-3 rotate-45 rounded-xs bg-inherit",
                        stacked
                          ? "-left-1 top-1/2 -translate-y-1/2"
                          : "-bottom-1 left-1/2 -translate-x-1/2",
                      )}
                    />
                  </div>
                )}
                <LabAnchor
                  threadRef={threadRef}
                  role="hero"
                  state="ready"
                  className={stacked ? "size-28 shrink-0" : "size-(--honey-size) shrink-0"}
                />
              </>
            ) : (
              <ConversationAgent
                threadRef={threadRef}
                threadKey={threadKey}
                showThought={paneLayout === "full"}
                onOpenThread={openThread}
              />
            ))}
        </div>
      )}
      {visible && !hiring && threadRef && !showHero && (
        <ConversationStrip threadRef={threadRef} onOpenThread={openThread} />
      )}
      <div
        ref={panel}
        data-honey-paper={threadKey !== null ? "" : undefined}
        className={
          threadKey !== null
            ? cn(
                "relative mx-2 mt-2 mb-3 flex min-h-0 min-w-0 flex-1 rounded-2xl border-2 bg-background text-foreground @min-[640px]/honey:mr-4 @min-[640px]/honey:mt-3 @min-[640px]/honey:mb-5 @min-[640px]/honey:rounded-4xl",
                hiring &&
                  "max-h-[calc(100cqh-2rem)] max-w-2xl self-center @min-[800px]/honey:mr-10",
                stacked && "mx-3 flex-initial self-stretch rounded-3xl",
              )
            : "contents"
        }
      >
        {threadKey !== null && (
          <span
            aria-hidden
            className={cn(
              "pointer-events-none absolute -left-3 hidden size-6 rotate-45 rounded-md bg-background [@container_honey_(width>=640px)_and_(height>=200px)]:block",
              hiring ? "top-1/2" : "bottom-[calc(var(--honey-floor)+var(--honey-size)*0.58-2rem)]",
            )}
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
  onOpenThread,
}: {
  threadRef: ScopedThreadRef;
  threadKey: string;
  showThought: boolean;
  onOpenThread: (ref: ScopedThreadRef) => void;
}) {
  const status = useLabStatus(threadRef);
  const crew = useAtomValue(labCrewAtom(threadRef));
  const crewRoom = useAtomValue(crewRoomAtom);
  const handOver = useHandOvers(crew);
  const { helper, phase } = handOver;
  return (
    <>
      {showThought && (
        <LabCrewLane crew={crew} room={crewRoom} handOver={handOver} onOpenThread={onOpenThread} />
      )}
      {showThought && (
        <div className="mx-2 grid w-[calc(100%-1.25rem)] max-w-44 items-end *:[grid-area:1/1] [@container_honey_(height<360px)]:hidden">
          <div
            key={threadKey}
            data-honey-thought=""
            data-honey-crew={
              crew.wayBack !== null ||
              crew.members.some((member) => member.state !== "done") ||
              undefined
            }
            className={cn(
              "transition-opacity duration-200 ease-out",
              helper !== null && phase !== "pack" && "opacity-0",
            )}
          >
            {status !== "idle" && <LabThought threadRef={threadRef} status={status} />}
          </div>
          {helper && phase === "give" && (
            <div key={helper.key} data-honey-result={crew.openSide}>
              <LabResult helper={helper} others={handOver.others} side={crew.openSide} />
            </div>
          )}
        </div>
      )}
      <LabAnchor
        threadRef={threadRef}
        role="hero"
        cast={crew.heroCast}
        state={labPose(status)}
        className="relative block size-(--honey-size) shrink-0"
      />
    </>
  );
}

function ConversationStrip({
  threadRef,
  onOpenThread,
}: {
  threadRef: ScopedThreadRef;
  onOpenThread: (ref: ScopedThreadRef) => void;
}) {
  const crew = useAtomValue(labCrewAtom(threadRef));
  const room = useAtomValue(crewRoomAtom);
  return room === "0x0x0" ? null : (
    <LabCrewStrip crew={crew} room={room} onOpenThread={onOpenThread} />
  );
}
