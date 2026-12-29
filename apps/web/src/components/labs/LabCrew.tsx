import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useAtomValue } from "@effect/atom-react";
import { useGT } from "gt-react";
import { AlertCircleIcon, ArrowUpLeftIcon, XIcon } from "lucide-react";
import { useEffect, useState } from "react";
import * as Atom from "effect/reactivity/Atom";

import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";
import { useLinkedThreadOpener } from "~/state/linkedThreadView";
import { textDirection } from "~/textDirection";
import { useRightPanelStore } from "../../rightPanelStore";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { LabAnchor, type LabCast } from "./DesktopLab";
import {
  beatMs,
  type CrewMember,
  followRoom,
  type HandOvers,
  nextBeat,
  NO_HAND_OVERS,
  speaksFor,
} from "./crew.logic";
import { type CrewRoom, type LabCrew, labRowCrewAtom, openSideOf, type RowHelper } from "./crew";
import type { LabSlot } from "./lab-scene";

const LANE_FLOOR_PX = 108;
const THOUGHT_ROOM_PX = 128;
const SPOT_HEIGHT_PX = 110;
const ROOMY_SPOT_HEIGHT_PX = 128;
const STAGGER_PX = 40;
const TWO_COLUMN_LANE_PX = 160;
const STRIP_PLACE_PX = 124;

/** Mirrors the lane variables in honey.css, so the crew never reaches the header or the bubble. */
export function resolveLaneRoom(width: number, height: number): CrewRoom {
  const lane = Math.min(204, Math.max(136, width * 0.19));
  const size = Math.min(180, lane - 12, height * 0.52);
  const floor = Math.min(LANE_FLOOR_PX, Math.max(12, height * 0.1));
  const columns = lane >= TWO_COLUMN_LANE_PX ? 2 : 1;
  const room = height - floor - size - THOUGHT_ROOM_PX - 8 - (columns === 2 ? STAGGER_PX : 0);
  const rows = Math.max(0, Math.min(columns === 2 ? 3 : 4, Math.floor(room / SPOT_HEIGHT_PX)));
  const pitch = Math.min(ROOMY_SPOT_HEIGHT_PX, Math.floor(room / Math.max(1, rows)));
  return `${columns}x${rows}x${pitch}`;
}

export function resolveStripRoom(width: number): CrewRoom {
  return `${Math.max(1, Math.floor((width - 24) / STRIP_PLACE_PX))}x1x0`;
}

/** Helpers that finish while you watch bring their work to the lead, one after another. */
export function useHandOvers(crew: LabCrew) {
  const [state, setState] = useState<HandOvers>(NO_HAND_OVERS);
  const next = followRoom(state, crew.leads ? crew : { ...crew, members: [] });
  if (next !== state) setState(next);

  const speaker = next.queue[0];
  // Every beat lasts differently, so its length also marks the next one.
  const pause = beatMs(next);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Time the hand-over's beats against the walk in the WebGL scene.
  useEffect(() => {
    if (speaker === undefined) return;
    const timer = window.setTimeout(() => setState(nextBeat), pause);
    return () => window.clearTimeout(timer);
  }, [speaker, pause]);

  const waiting = next.queue.flatMap(
    (key) => crew.members.find((member) => member.key === key) ?? [],
  );
  return { helper: waiting[0] ?? null, phase: next.phase, others: speaksFor(next), waiting };
}

export type HandOver = ReturnType<typeof useHandOvers>;

const POSES = {
  working: "working",
  attention: "attention",
  failed: "ready",
  done: "ready",
} as const satisfies Record<CrewMember["state"], LabSlot["state"]>;

type Person = Omit<CrewMember, "cast" | "result" | "state"> & {
  /** Null for a lead, which its own thread casts. */
  readonly cast: LabCast | null;
  readonly state: CrewMember["state"] | "lead";
  readonly pose: LabSlot["state"];
};

const personOf = (member: CrewMember): Person => ({ ...member, pose: POSES[member.state] });

/** Who stands in the room, in view and beyond its last place. */
function peopleInRoom(crew: LabCrew, waiting: ReadonlyArray<CrewMember>) {
  const people = crew.members.filter((member) => member.state !== "done").map(personOf);
  if (crew.wayBack) {
    const lead = { key: "lead", state: "lead", opens: "thread", remoteLabel: null } as const;
    people.unshift({ ...crew.wayBack, ...lead });
  }
  const inView = [...waiting.map(personOf), ...people].filter(
    (person) => person.place < crew.places,
  );
  // Someone new comes in once the helper before it has left the place.
  const standing = inView.filter(
    (person, index) => inView.findIndex((other) => other.place === person.place) === index,
  );
  return { standing, more: people.filter((person) => person.place >= crew.places).length };
}

export function LabCrewLane({
  crew,
  room,
  handOver,
  onOpenThread,
}: {
  crew: LabCrew;
  room: CrewRoom;
  handOver: HandOver;
  onOpenThread: (ref: ScopedThreadRef) => void;
}) {
  const gt = useGT();
  const [columns = 0, rows = 0, pitch = 0] = room.split("x").map(Number);
  const atDesk = handOver.phase === "pack" ? null : handOver.helper;
  const { standing, more } = peopleInRoom(
    crew,
    atDesk ? handOver.waiting.slice(1) : handOver.waiting,
  );
  const position = (place: number) => ({
    left: columns === 1 ? "0%" : `${(place % columns) * 50}%`,
    width: `${100 / columns}%`,
    bottom: Math.floor(place / columns) * pitch + (place % columns) * STAGGER_PX,
  });
  return (
    <>
      {rows > 0 && standing.length + more > 0 && (
        <ul
          aria-label={gt`Subagents`}
          className="absolute inset-x-1 bottom-[calc(var(--honey-floor)+var(--honey-size)+8rem)]"
        >
          {standing.map((person) => (
            <li key={person.key} className="absolute" style={position(person.place)}>
              <CrewSpot
                crew={crew}
                person={person}
                turn={columns === 1 || person.place % 2 === 0 ? 0.42 : -0.45}
                onOpenThread={onOpenThread}
              />
            </li>
          ))}
          {more > 0 && (
            <li className="absolute mb-1 flex justify-center" style={position(crew.places)}>
              <CrewOverflow crew={crew} count={more} onOpenThread={onOpenThread} />
            </li>
          )}
        </ul>
      )}
      {atDesk && (
        <LabAnchor
          key={atDesk.key}
          threadRef={atDesk.ref}
          role="crew"
          cast={atDesk.cast}
          state="ready"
          spot="desk"
          turn={crew.openSide === "left" ? 0.95 : -0.95}
          carrying={handOver.phase === "bring"}
          className={cn(
            "absolute bottom-[calc(var(--honey-floor)+var(--honey-size)*0.24)] h-19 w-16",
            crew.openSide === "left" ? "left-0" : "right-1",
          )}
        />
      )}
    </>
  );
}

/** A narrow window has no lane, so the crew stands on top of the conversation in one line. */
export function LabCrewStrip({
  crew,
  room,
  onOpenThread,
}: {
  crew: LabCrew;
  room: CrewRoom;
  onOpenThread: (ref: ScopedThreadRef) => void;
}) {
  const gt = useGT();
  const { standing, more } = peopleInRoom(crew, []);
  if (standing.length + more === 0) return null;
  return (
    <ul
      data-lab-crew-strip=""
      aria-label={gt`Subagents`}
      className="grid h-17 shrink-0 items-end gap-1 px-3 pt-2"
      style={{ gridTemplateColumns: `repeat(${Number.parseInt(room)}, minmax(0, 1fr))` }}
    >
      {standing.map((person) => (
        <li
          key={person.key}
          className="row-start-1 min-w-0"
          style={{ gridColumnStart: person.place + 1 }}
        >
          <CrewSpot crew={crew} person={person} turn={0.42} beside onOpenThread={onOpenThread} />
        </li>
      ))}
      {more > 0 && (
        <li className="row-start-1 mb-3" style={{ gridColumnStart: crew.places + 1 }}>
          <CrewOverflow crew={crew} count={more} onOpenThread={onOpenThread} />
        </li>
      )}
    </ul>
  );
}

const pressableClassName =
  "pointer-events-auto cursor-pointer rounded-2xl outline-none transition-colors duration-150 hover:bg-(--honey-label)/10 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-(--honey-label)/70";

function CrewSpot({
  crew,
  person,
  turn,
  beside = false,
  onOpenThread,
}: {
  crew: LabCrew;
  person: Person;
  turn: number;
  beside?: boolean;
  onOpenThread: (ref: ScopedThreadRef) => void;
}) {
  const gt = useGT();
  const { opens, ref, remoteLabel, state } = person;
  const title = person.title ?? gt`Subagent`;
  const [clippedTitle, setClippedTitle] = useState<string | null>(null);
  const linked = useLinkedThreadOpener(
    crew.ref,
    opens === "remote" ? { ...ref, label: remoteLabel ?? "" } : undefined,
    title,
  );
  const hasRobot = person.cast === null;
  const Badge = state === "attention" ? AlertCircleIcon : state === "failed" ? XIcon : null;
  const content = (
    <>
      <span
        className={cn(
          "relative block shrink-0",
          beside ? "h-15 w-12" : "h-19 w-full",
          beside && hasRobot && "mr-2",
        )}
      >
        <LabAnchor
          threadRef={ref}
          role="crew"
          cast={person.cast}
          state={person.pose}
          spot={String(person.place)}
          turn={state === "failed" ? 0 : turn}
          carrying={state === "done"}
          className="absolute inset-0"
        />
        {Badge && (
          <span className="absolute top-0 left-1/2 flex size-4.5 -translate-x-7 items-center justify-center rounded-full bg-(--honey-alert) text-white">
            <Badge aria-hidden className="size-3" strokeWidth={3} />
          </span>
        )}
        {state === "lead" && (
          <ArrowUpLeftIcon
            aria-hidden
            className={cn(
              "absolute top-0.5 left-1/2 size-3.5",
              hasRobot && openSideOf(ref) === "right"
                ? "translate-x-5"
                : beside
                  ? "-translate-x-7.5"
                  : "-translate-x-9",
            )}
            strokeWidth={2.5}
          />
        )}
      </span>
      <span
        ref={(label) => {
          if (label === null) return;
          return observeResize(label, () =>
            setClippedTitle(label.scrollHeight > label.clientHeight ? title : null),
          );
        }}
        aria-hidden
        dir={textDirection(title)}
        data-honey-label=""
        className="mb-1 line-clamp-2 px-0.5 text-xs leading-tight font-medium text-balance wrap-anywhere"
        style={{ animationDelay: `${640 + person.place * 160}ms` }}
      >
        {title}
      </span>
      <span className="sr-only">
        {state === "lead"
          ? gt`Back to ${{ title }}`
          : state === "attention"
            ? gt`${{ title }}, needs input`
            : state === "failed"
              ? gt`${{ title }}, failed`
              : state === "done"
                ? gt`${{ title }}, done`
                : gt`${{ title }}, working`}
      </span>
    </>
  );
  const className = cn(
    "relative flex w-full items-center text-(--honey-label)",
    beside ? "max-w-40 gap-1 text-left" : "flex-col",
  );
  return (
    <Tooltip disabled={clippedTitle !== title}>
      <TooltipTrigger
        render={
          opens === null ? (
            <div className={cn(className, "pointer-events-auto")} />
          ) : (
            <button
              type="button"
              className={cn(className, pressableClassName)}
              onClick={() => {
                if (opens === "thread") onOpenThread(ref);
                else if (opens === "panel") openSubagents(crew.ref);
                else linked?.open("primary");
              }}
            />
          )
        }
      >
        {content}
      </TooltipTrigger>
      <TooltipPopup side="right">{title}</TooltipPopup>
    </Tooltip>
  );
}

const openSubagents = (ref: ScopedThreadRef) =>
  useRightPanelStore.getState().open(ref, "subagents");

/** Counts the others and lists them all beside the lead they work for. */
function CrewOverflow({
  crew,
  count,
  onOpenThread,
}: {
  crew: LabCrew;
  count: number;
  onOpenThread: (ref: ScopedThreadRef) => void;
}) {
  const gt = useGT();
  return (
    <button
      type="button"
      onClick={() => {
        const lead = crew.leads ? crew.ref : crew.wayBack?.ref;
        if (!lead) return;
        openSubagents(lead);
        if (!crew.leads) onOpenThread(lead);
      }}
      className={cn(pressableClassName, "px-2 py-2 text-xs font-medium text-(--honey-label)")}
    >
      {gt`${{ count }} more`}
    </button>
  );
}

// The front place first, then further back into the lab.
const ROW_PLACES = [
  "left-[24%] bottom-0",
  "left-[2%] bottom-[14%]",
  "left-[30%] bottom-[34%]",
] as const;

const NOBODY: ReadonlyArray<RowHelper> = [];
const NOBODY_ATOM = Atom.make(NOBODY).pipe(Atom.withLabel("labs-row-crew:none"));

/** Helpers keep to their places, and someone from further back fills the ones left open. */
function rowPlaces(helpers: ReadonlyArray<RowHelper>) {
  const inFront = helpers.filter(({ place }) => place < ROW_PLACES.length);
  const behind = helpers
    .filter(({ place }) => place >= ROW_PLACES.length)
    .toSorted((a, b) => a.place - b.place);
  return ROW_PLACES.flatMap((className, place) => {
    const helper = inFront.find((other) => other.place === place) ?? behind.shift();
    return helper ? [{ className, helper }] : [];
  });
}

/** A sidebar lab. A lead with helpers at work has people there, where others keep a machine. */
export function LabRow({
  threadRef,
  state,
  hasCrew,
  isActive,
  isOpen,
  className,
}: {
  threadRef: ScopedThreadRef;
  state: LabSlot["state"];
  hasCrew: boolean;
  isActive: boolean;
  /** Whether this very thread is open, and not a helper further down. */
  isOpen: boolean;
  className?: string;
}) {
  // With a helper open, the crew is in its room and this row stands in for it.
  const isHome = hasCrew && (isOpen || !isActive);
  const people = rowPlaces(useAtomValue(isHome ? labRowCrewAtom(threadRef, isOpen) : NOBODY_ATOM));
  return (
    <span className={cn("relative block", className)}>
      <LabAnchor
        role="row"
        threadRef={threadRef}
        state={state}
        rig={people.length === 0 || isActive}
        className="absolute inset-0"
      />
      {people.map(({ className: place, helper }) => (
        <LabAnchor
          key={helper.key}
          role="row"
          threadRef={helper.ref}
          cast={helper.cast}
          state={POSES[helper.state]}
          rig={false}
          className={cn("absolute h-8 w-5", place)}
        />
      ))}
    </span>
  );
}
