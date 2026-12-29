import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { leadAvatar } from "@t3tools/shared/leadAvatar";
import {
  createContext,
  use,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { isElectron } from "~/env";
import { cn } from "~/lib/utils";
import type { LabSlot } from "./lab-scene";

export const desktopLabsEnabled = isElectron;

const VIEWPORT_SELECTOR = '[data-slot="scroll-area-viewport"]';
const ROW_ITEM_SELECTOR = "[data-thread-item], li";
// Keep a small overscan so scrolled-in rows are tracked before crossing the edge without waking distant content-visibility:auto rows.
const ROW_INTERSECTION_MARGIN = "10% 0px";
const SIDEBAR_ATTRS = [
  "data-state",
  "data-collapsible",
  "data-open",
  "data-closed",
  "inert",
  "hidden",
  "style",
];
const CONTAINER_ATTRS = ["style", "hidden"];
const LAYOUT_TRANSITIONS = new Set([
  "left",
  "right",
  "top",
  "bottom",
  "width",
  "height",
  "transform",
  "translate",
]);

type Anchor = Omit<LabSlot, "door" | "x" | "y" | "width" | "height">;
/** Who stands in a lab, when it is not the lead its thread id picks. */
export type LabCast = Pick<LabSlot, "avatar" | "helper">;

type RowEntry = {
  viewport: HTMLElement | null;
  item: HTMLElement;
  box: HTMLElement | null;
};

type AnchorListener = {
  add: (element: HTMLElement, anchor: Anchor) => void;
  update: (element: HTMLElement, anchor: Anchor) => void;
  remove: (element: HTMLElement, role: LabSlot["role"]) => void;
};

type LabRegistry = {
  anchors: Map<HTMLElement, Anchor>;
  listener?: AnchorListener;
};

const LabContext = createContext<LabRegistry | null>(null);

function sameSlots(previous: readonly LabSlot[] | null, next: readonly LabSlot[]) {
  if (!previous || previous.length !== next.length) return false;
  for (let i = 0; i < next.length; i++) {
    const a = previous[i]!;
    const b = next[i]!;
    if (
      a.key !== b.key ||
      a.avatar !== b.avatar ||
      a.helper !== b.helper ||
      a.role !== b.role ||
      a.state !== b.state ||
      a.spot !== b.spot ||
      a.turn !== b.turn ||
      a.rig !== b.rig ||
      a.carrying !== b.carrying ||
      a.door !== b.door ||
      a.x !== b.x ||
      a.y !== b.y ||
      a.width !== b.width ||
      a.height !== b.height
    ) {
      return false;
    }
  }
  return true;
}

function isFiniteRunning(animation: Animation) {
  return (
    animation.playState === "running" &&
    (animation.effect?.getComputedTiming().iterations ?? 1) !== Number.POSITIVE_INFINITY
  );
}

function intersects(
  rect: DOMRectReadOnly,
  left: number,
  top: number,
  right: number,
  bottom: number,
) {
  return (
    rect.width > 0 &&
    rect.height > 0 &&
    rect.right > left &&
    rect.left < right &&
    rect.bottom > top &&
    rect.top < bottom
  );
}

export function LabAnchor({
  threadRef,
  role,
  state = "idle",
  cast,
  spot = "",
  turn = 0,
  rig = true,
  carrying = false,
  className,
}: {
  threadRef: ScopedThreadRef;
  role: LabSlot["role"];
  state?: LabSlot["state"];
  cast?: LabCast | null;
  spot?: string;
  turn?: number;
  rig?: boolean;
  carrying?: boolean;
  className?: string;
}) {
  const registry = use(LabContext);
  const elementRef = useRef<HTMLSpanElement>(null);
  const key = scopedThreadKey(threadRef);
  const avatar = cast?.avatar ?? leadAvatar(threadRef.threadId);
  const helper = cast?.helper ?? false;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keep observation tied to the DOM node through identity and status changes.
  useLayoutEffect(() => {
    const element = elementRef.current;
    if (!registry || !element) return;
    return () => {
      registry.anchors.delete(element);
      registry.listener?.remove(element, role);
    };
  }, [registry, role]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Send only changed slots to this window's WebGL stage.
  useLayoutEffect(() => {
    const element = elementRef.current;
    if (!registry || !element) return;
    const existing = registry.anchors.has(element);
    const anchor = { key, avatar, helper, role, state, spot, turn, rig, carrying };
    registry.anchors.set(element, anchor);
    if (existing) registry.listener?.update(element, anchor);
    else registry.listener?.add(element, anchor);
  }, [registry, key, avatar, helper, role, state, spot, turn, rig, carrying]);
  return (
    <span
      ref={elementRef}
      aria-hidden="true"
      className={cn("pointer-events-none block", className)}
    />
  );
}

function observeLabs(canvas: HTMLCanvasElement, registry: LabRegistry) {
  const { anchors } = registry;
  const doc = canvas.ownerDocument;
  const defaultView = doc.defaultView;
  if (!defaultView) return;
  const view = defaultView;

  let scene: ReturnType<typeof import("./lab-scene").createLabScene> | undefined;
  const motion = view.matchMedia("(prefers-reduced-motion: reduce)");
  const heroes = new Map<HTMLElement, HTMLElement | null>();
  const rows = new Map<HTMLElement, RowEntry>();
  const viewports = new Map<HTMLElement | null, Set<HTMLElement>>();
  const rowBoxes = new Map<HTMLElement, HTMLElement>();
  const visibleRows = new Map<HTMLElement, HTMLElement>();
  const observedSizes = new Map<Element, number>();
  const activeTransitions = new Set<string>();

  let activeViewport: HTMLElement | null = null;
  let activeContainer: HTMLElement | null = null;
  let activeGap: HTMLElement | null = null;
  let activeList: HTMLElement | null = null;
  let rowIntersection: IntersectionObserver | undefined;
  let frame = 0;
  let dirty = false;
  let trackAnimations = false;
  let disposed = false;
  let loading = false;
  let lastClip = "";
  let lastSlots: LabSlot[] | null = null;
  let lastWidth = -1;
  let lastHeight = -1;
  let lastDpr = -1;
  let lastReduced = false;

  function schedule() {
    if (disposed || frame) return;
    if (doc.hidden) {
      dirty = true;
      return;
    }
    frame = view.requestAnimationFrame(measure);
  }

  // Native ResizeObserver avoids React flushSync overhead and tracks only active/visible boxes.
  const resize = new view.ResizeObserver(schedule);
  function observeSize(element: Element) {
    const count = observedSizes.get(element) ?? 0;
    observedSizes.set(element, count + 1);
    if (count === 0) resize.observe(element);
  }
  function unobserveSize(element: Element) {
    const count = observedSizes.get(element);
    if (!count) return;
    if (count === 1) {
      observedSizes.delete(element);
      resize.unobserve(element);
    } else {
      observedSizes.set(element, count - 1);
    }
  }

  const listObserver = new view.MutationObserver(() => {
    trackAnimations = true;
    schedule();
  });
  const sidebarObserver = new view.MutationObserver(schedule);

  function onTransitionStart(event: TransitionEvent) {
    if (event.target !== activeContainer || !LAYOUT_TRANSITIONS.has(event.propertyName)) return;
    activeTransitions.add(event.propertyName);
    schedule();
  }

  function onTransitionEnd(event: TransitionEvent) {
    if (event.target !== activeContainer) return;
    if (
      activeTransitions.delete(event.propertyName) ||
      LAYOUT_TRANSITIONS.has(event.propertyName)
    ) {
      schedule();
    }
  }

  // Badges appearing beside the scientist can move its slot without resizing the row.
  function unobserveVisibleRow(element: HTMLElement, box: HTMLElement) {
    const cluster = visibleRows.get(element);
    if (!cluster) return false;
    visibleRows.delete(element);
    unobserveSize(cluster);
    unobserveSize(box);
    return true;
  }

  function onIntersect(entries: readonly IntersectionObserverEntry[]) {
    let changed = false;
    for (const entry of entries) {
      const box = entry.target as HTMLElement;
      const element = rowBoxes.get(box);
      if (!element) continue;
      if (entry.isIntersecting) {
        if (!visibleRows.has(element)) {
          // The lab fills a fixed box of its own, and the badges are beside that box.
          const cluster = element.parentElement?.parentElement ?? box;
          visibleRows.set(element, cluster);
          observeSize(cluster);
          observeSize(box);
          changed = true;
        }
      } else if (unobserveVisibleRow(element, box)) {
        changed = true;
      }
    }
    if (changed) schedule();
  }

  function observeRow(element: HTMLElement, entry: RowEntry) {
    if (!rowIntersection) return;
    // Observe the outer row box rather than its descendant so content-visibility:auto rows stay skipped offscreen.
    const box = rowBoxes.has(entry.item) ? element : entry.item;
    entry.box = box;
    rowBoxes.set(box, element);
    rowIntersection.observe(box);
  }

  function unobserveRow(element: HTMLElement, entry: RowEntry) {
    const box = entry.box;
    if (!box) return;
    rowIntersection?.unobserve(box);
    rowBoxes.delete(box);
    unobserveVisibleRow(element, box);
    entry.box = null;
  }

  function unbindList() {
    listObserver.disconnect();
    if (activeList) {
      unobserveSize(activeList);
      activeList = null;
    }
  }

  function bindList(item: HTMLElement, viewport: HTMLElement) {
    const parent = item.parentElement;
    const next =
      parent && parent !== item && viewport.contains(parent) && item.matches(ROW_ITEM_SELECTOR)
        ? parent
        : (viewport.querySelector<HTMLElement>('[data-slot="sidebar-content"]') ?? viewport);
    if (next === activeList) return;
    unbindList();
    activeList = next;
    observeSize(next);
    listObserver.observe(next, { childList: true });
    if (next !== viewport && next.parentElement && viewport.contains(next.parentElement)) {
      listObserver.observe(next.parentElement, { childList: true });
    }
  }

  function ensureList(viewport: HTMLElement) {
    const first = viewports.get(viewport)?.values().next().value;
    const firstEntry = first ? rows.get(first) : undefined;
    if (firstEntry) bindList(firstEntry.item, viewport);
  }

  function detachViewport() {
    if (!rowIntersection) return;
    rowIntersection.disconnect();
    rowIntersection = undefined;
    for (const [box, element] of rowBoxes) {
      unobserveVisibleRow(element, box);
      const entry = rows.get(element);
      if (entry) entry.box = null;
    }
    rowBoxes.clear();
    unbindList();
    sidebarObserver.disconnect();
    if (activeGap) {
      unobserveSize(activeGap);
      activeGap = null;
    }
    if (activeContainer) {
      activeContainer.removeEventListener("transitionstart", onTransitionStart);
      activeContainer.removeEventListener("transitionend", onTransitionEnd);
      activeContainer.removeEventListener("transitioncancel", onTransitionEnd);
      activeContainer = null;
    }
    activeTransitions.clear();
    trackAnimations = false;
    activeViewport?.removeEventListener("scroll", schedule);
    activeViewport = null;
  }

  function attachViewport(viewport: HTMLElement | null) {
    detachViewport();
    activeViewport = viewport;
    rowIntersection = new view.IntersectionObserver(
      onIntersect,
      viewport
        ? { root: viewport, rootMargin: ROW_INTERSECTION_MARGIN }
        : { rootMargin: ROW_INTERSECTION_MARGIN },
    );
    const group = viewports.get(viewport);
    if (group) {
      for (const element of group) {
        const entry = rows.get(element);
        if (entry) observeRow(element, entry);
      }
    }
    if (!viewport) return;
    viewport.addEventListener("scroll", schedule, { passive: true });
    const sidebar = viewport.closest<HTMLElement>('[data-slot="sidebar"]');
    const container =
      sidebar?.querySelector<HTMLElement>('[data-slot="sidebar-container"]') ?? sidebar ?? null;
    const gap = sidebar?.querySelector<HTMLElement>('[data-slot="sidebar-gap"]') ?? null;
    if (sidebar) {
      sidebarObserver.observe(sidebar, { attributes: true, attributeFilter: SIDEBAR_ATTRS });
    }
    if (container && container !== sidebar) {
      sidebarObserver.observe(container, { attributes: true, attributeFilter: CONTAINER_ATTRS });
    }
    if (container) {
      activeContainer = container;
      container.addEventListener("transitionstart", onTransitionStart);
      container.addEventListener("transitionend", onTransitionEnd);
      container.addEventListener("transitioncancel", onTransitionEnd);
    }
    if (gap) {
      activeGap = gap;
      observeSize(gap);
    }
    ensureList(viewport);
  }

  function pickViewport(): HTMLElement | null | undefined {
    if (viewports.size === 0) return undefined;
    if (viewports.size === 1) {
      const only = viewports.keys().next().value ?? null;
      return only && !only.isConnected ? undefined : only;
    }
    let laidOut: HTMLElement | null = null;
    let connected: HTMLElement | null = null;
    for (const candidate of viewports.keys()) {
      if (!candidate?.isConnected) continue;
      connected ??= candidate;
      if (candidate.getClientRects().length === 0) continue;
      if (intersects(candidate.getBoundingClientRect(), 0, 0, view.innerWidth, view.innerHeight)) {
        return candidate;
      }
      laidOut ??= candidate;
    }
    return laidOut ?? connected ?? (viewports.has(null) ? null : undefined);
  }

  function syncViewport() {
    const next = pickViewport();
    if (next === undefined) {
      detachViewport();
      return;
    }
    if (rowIntersection && next === activeViewport) return;
    attachViewport(next);
  }

  function measure() {
    frame = 0;
    if (disposed || doc.hidden) return;
    if (anchors.size === 0 && !scene && !lastClip) return;
    if (
      viewports.size > 1 ||
      (activeViewport && !activeViewport.isConnected) ||
      (!rowIntersection && viewports.size > 0)
    ) {
      syncViewport();
    }
    if (activeViewport && !activeList?.isConnected) ensureList(activeViewport);

    const viewWidth = view.innerWidth;
    const viewHeight = view.innerHeight;
    const bounds = activeViewport ? activeViewport.getBoundingClientRect() : null;
    const clipLeft = bounds ? Math.max(0, bounds.left) : 0;
    const clipRight = bounds ? Math.min(viewWidth, bounds.right) : viewWidth;
    const clipTop = bounds ? Math.max(0, bounds.top) : 0;
    const clipBottom = bounds ? Math.min(viewHeight, bounds.bottom) : viewHeight;
    const rowsVisible = clipRight > clipLeft && clipBottom > clipTop;
    const slots: LabSlot[] = [];
    let rowAnimating = false;

    if (rowsVisible) {
      for (const element of visibleRows.keys()) {
        const anchor = anchors.get(element);
        const box = rows.get(element)?.box;
        if (!anchor || !box) continue;
        if (trackAnimations && !rowAnimating && box.getAnimations?.().some(isFiniteRunning)) {
          rowAnimating = true;
        }
        if (
          box !== element &&
          !intersects(box.getBoundingClientRect(), clipLeft, clipTop, clipRight, clipBottom)
        ) {
          continue;
        }
        const rect = element.getBoundingClientRect();
        if (!intersects(rect, clipLeft, clipTop, clipRight, clipBottom)) continue;
        slots.push({
          ...anchor,
          door: 0,
          x: rect.x,
          y: rect.y,
          width: rect.width,
          height: rect.height,
        });
      }
    }

    for (const [element, container] of heroes) {
      const anchor = anchors.get(element);
      if (!anchor) continue;
      const rect = element.getBoundingClientRect();
      if (!intersects(rect, 0, 0, viewWidth, viewHeight)) continue;
      slots.push({
        ...anchor,
        door: anchor.role === "crew" && container ? container.getBoundingClientRect().left : 0,
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
      });
    }

    // Clip scrolled rows beneath the sidebar header and footer, leaving the walk across the divider open.
    const clip =
      rowsVisible && bounds
        ? `polygon(0 ${bounds.top}px, ${bounds.right}px ${bounds.top}px, ${bounds.right}px 0, 100% 0, 100% 100%, ${bounds.right}px 100%, ${bounds.right}px ${bounds.bottom}px, 0 ${bounds.bottom}px)`
        : "";
    if (lastClip !== clip) {
      lastClip = clip;
      canvas.style.clipPath = clip;
    }

    const dpr = view.devicePixelRatio;
    const reduced = motion.matches;
    if (scene) {
      if (
        viewWidth !== lastWidth ||
        viewHeight !== lastHeight ||
        dpr !== lastDpr ||
        reduced !== lastReduced ||
        !sameSlots(lastSlots, slots)
      ) {
        lastWidth = viewWidth;
        lastHeight = viewHeight;
        lastDpr = dpr;
        lastReduced = reduced;
        lastSlots = slots;
        scene.update(slots, reduced);
      }
    } else if (slots.length > 0 && !loading) {
      loading = true;
      void import("./lab-scene")
        .then(({ createLabScene }) => {
          if (disposed) return;
          scene = createLabScene(canvas);
          schedule();
        })
        .catch((error: unknown) => {
          console.warn("Could not start desktop labs", error);
        });
    }

    let keepMeasuring = false;
    if (trackAnimations) {
      trackAnimations = rowAnimating;
      if (rowAnimating) keepMeasuring = true;
    }
    if (activeTransitions.size > 0) {
      const animations = activeContainer?.getAnimations?.();
      if (!activeContainer?.isConnected || (animations && !animations.some(isFiniteRunning))) {
        activeTransitions.clear();
      } else {
        keepMeasuring = true;
      }
    }
    if (keepMeasuring) schedule();
  }

  function add(element: HTMLElement, anchor: Anchor) {
    if (anchor.role !== "row") {
      const container =
        element.closest<HTMLElement>("[data-honey-conversation]") ?? element.parentElement;
      heroes.set(element, container);
      observeSize(element);
      if (container) observeSize(container);
      schedule();
      return;
    }
    const viewport = element.closest<HTMLElement>(VIEWPORT_SELECTOR);
    const item = element.closest<HTMLElement>(ROW_ITEM_SELECTOR) ?? element;
    const entry: RowEntry = { viewport, item, box: null };
    rows.set(element, entry);
    let group = viewports.get(viewport);
    const isNewViewport = !group;
    if (!group) {
      group = new Set();
      viewports.set(viewport, group);
      if (viewport) observeSize(viewport);
    }
    group.add(element);
    if (!rowIntersection) {
      syncViewport();
      return;
    }
    if (isNewViewport) {
      schedule();
      return;
    }
    if (viewport === activeViewport) {
      observeRow(element, entry);
      if (viewport && !activeList?.isConnected) bindList(item, viewport);
    }
  }

  function update(element: HTMLElement, anchor: Anchor) {
    if (anchor.role !== "row" || visibleRows.has(element)) schedule();
  }

  function remove(element: HTMLElement, role: LabSlot["role"]) {
    if (role !== "row") {
      const container = heroes.get(element);
      if (!heroes.delete(element)) return;
      unobserveSize(element);
      if (container) unobserveSize(container);
      schedule();
      return;
    }
    const entry = rows.get(element);
    if (!entry) return;
    rows.delete(element);
    const wasVisible = visibleRows.has(element);
    unobserveRow(element, entry);
    const group = viewports.get(entry.viewport);
    if (group) {
      group.delete(element);
      if (group.size === 0) {
        viewports.delete(entry.viewport);
        if (entry.viewport) unobserveSize(entry.viewport);
        if (rowIntersection && entry.viewport === activeViewport) {
          syncViewport();
          schedule();
          return;
        }
      }
    }
    if (wasVisible) schedule();
  }

  function onVisibilityChange() {
    if (doc.hidden) {
      if (frame) {
        view.cancelAnimationFrame(frame);
        frame = 0;
        dirty = true;
      }
      return;
    }
    if (dirty) {
      dirty = false;
      schedule();
    }
  }

  registry.listener = { add, update, remove };
  for (const [element, anchor] of anchors) add(element, anchor);
  view.addEventListener("resize", schedule);
  view.addEventListener("scroll", schedule, { passive: true });
  doc.addEventListener("visibilitychange", onVisibilityChange);
  motion.addEventListener("change", schedule);

  return () => {
    disposed = true;
    delete registry.listener;
    detachViewport();
    resize.disconnect();
    observedSizes.clear();
    heroes.clear();
    rows.clear();
    viewports.clear();
    view.removeEventListener("resize", schedule);
    view.removeEventListener("scroll", schedule);
    doc.removeEventListener("visibilitychange", onVisibilityChange);
    motion.removeEventListener("change", schedule);
    view.cancelAnimationFrame(frame);
    if (lastClip) canvas.style.clipPath = "";
    scene?.dispose();
  };
}

export function DesktopLabs({ enabled, children }: { enabled: boolean; children: ReactNode }) {
  const [registry] = useState<LabRegistry>(() => ({ anchors: new Map() }));
  const canvas = useRef<HTMLCanvasElement>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- One canvas connects the sidebar and the conversation in this workspace.
  useEffect(() => {
    if (enabled && canvas.current) return observeLabs(canvas.current, registry);
  }, [enabled, registry]);
  return (
    <LabContext value={enabled ? registry : null}>
      {children}
      {enabled && (
        <canvas
          ref={canvas}
          aria-hidden="true"
          className="pointer-events-none fixed top-0 left-0 z-20"
        />
      )}
    </LabContext>
  );
}
