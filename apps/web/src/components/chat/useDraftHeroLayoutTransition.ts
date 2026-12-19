import { useStableCallback } from "../../hooks/useStableCallback";
import { useLayoutEffect, useRef } from "react";
import {
  DRAFT_HERO_TRANSITION_ANIMATION_ID,
  DRAFT_HERO_TRANSITION_EASING,
} from "./draftHeroTransition";

function expandHiringPaper(paper: HTMLElement, from: DOMRect, duration: number) {
  const to = paper.getBoundingClientRect();
  const inset = [
    from.top - to.top,
    to.right - from.right,
    to.bottom - from.bottom,
    from.left - to.left,
  ];
  // Reveal the final layout without resizing the timeline or stretching the editor on each frame.
  return paper.animate(
    [
      { clipPath: `inset(${inset.join("px ")}px round 2rem)` },
      { clipPath: "inset(-4rem round 2rem)" },
    ],
    { duration, easing: "cubic-bezier(0.22, 0.7, 0.25, 1)" },
  );
}

export function useDraftHeroLayoutTransition(
  isDraftHeroState: boolean,
  animationsActive: boolean,
  animationDurationMs: number,
) {
  const transitionGroupRef = useRef<HTMLDivElement | null>(null);
  const composerAnchorRef = useRef<HTMLDivElement | null>(null);
  const previousStateRef = useRef(isDraftHeroState);
  const previousComposerRectRef = useRef<DOMRect | null>(null);
  const hiringPaperRef = useRef<DOMRect | null>(null);
  const animationRef = useRef<Animation | null>(null);
  const captureComposerRect = useStableCallback(() => {
    previousComposerRectRef.current = composerAnchorRef.current?.getBoundingClientRect() ?? null;
    hiringPaperRef.current =
      composerAnchorRef.current
        ?.closest("[data-honey-hiring] [data-honey-paper]")
        ?.getBoundingClientRect() ?? null;
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures the committed composer rect and starts a FLIP Web Animation before paint
  useLayoutEffect(() => {
    const transitionGroup = transitionGroupRef.current;
    const nextComposerRect = composerAnchorRef.current?.getBoundingClientRect() ?? null;
    const stateChanged = previousStateRef.current !== isDraftHeroState;
    const mobileComposerTransitionActive =
      typeof document !== "undefined" &&
      document.documentElement.dataset.mobileComposerRouteTransition === "true";

    animationRef.current?.cancel();
    animationRef.current = null;
    const previousComposerRect = previousComposerRectRef.current;
    const from = hiringPaperRef.current;
    hiringPaperRef.current = null;
    const paper = from && transitionGroup?.closest<HTMLElement>("[data-honey-paper]");
    const animate = paper
      ? !paper.ownerDocument.defaultView?.matchMedia("(prefers-reduced-motion: reduce)").matches
      : animationsActive;
    let expansion: Animation | undefined;
    if (
      stateChanged &&
      animate &&
      !mobileComposerTransitionActive &&
      transitionGroup &&
      previousComposerRect &&
      nextComposerRect &&
      typeof transitionGroup.animate === "function"
    ) {
      const scale =
        paper && nextComposerRect.width > previousComposerRect.width
          ? previousComposerRect.width / nextComposerRect.width
          : 1;
      const translateX =
        previousComposerRect.left -
        nextComposerRect.left +
        (nextComposerRect.width * (scale - 1)) / 2;
      const translateY = previousComposerRect.top - nextComposerRect.top;
      const duration = paper ? 420 : animationDurationMs;
      if (from && paper) expansion = expandHiringPaper(paper, from, duration);
      if (scale !== 1 || Math.abs(translateX) >= 0.5 || Math.abs(translateY) >= 0.5) {
        const animation = transitionGroup.animate(
          [
            {
              transformOrigin: "top",
              transform: `translate3d(${translateX}px, ${translateY}px, 0) scale(${scale})`,
            },
            { transformOrigin: "top", transform: "translate3d(0, 0, 0) scale(1)" },
          ],
          {
            duration,
            easing: DRAFT_HERO_TRANSITION_EASING,
          },
        );
        animation.id = DRAFT_HERO_TRANSITION_ANIMATION_ID;
        animationRef.current = animation;
        void animation.finished
          .catch(() => undefined)
          .then(() => {
            if (animationRef.current === animation) animationRef.current = null;
          });
      }
    }
    previousStateRef.current = isDraftHeroState;
    previousComposerRectRef.current = nextComposerRect;
    return () => expansion?.cancel();
  }, [animationDurationMs, animationsActive, isDraftHeroState]);

  return { transitionGroupRef, composerAnchorRef, captureComposerRect } as const;
}
