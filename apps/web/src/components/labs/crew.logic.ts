import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { leadAvatar } from "@t3tools/shared/leadAvatar";

import type { LabCast } from "./DesktopLab";

const FACES = 6;
const STYLES = Array.from({ length: FACES }, (_, style) => style);

/** The face a helper was given when it first turned up, and the place it stands in. */
export type Part = { readonly person: number; readonly place: number };
/** By helper, whoever sat down last at the end. */
export type CastBook = Map<string, Part>;

function firstFree(taken: ReadonlySet<number>): number {
  let place = 0;
  while (taken.has(place)) place += 1;
  return place;
}

/** A helper has a hairstyle its lead lacks. The id picks it, then the next free one after it. */
function castPerson(key: string, leadPerson: number, taken: ReadonlySet<number>) {
  const styles = STYLES.filter((style) => style !== leadPerson % FACES);
  const first = leadAvatar(key) % styles.length;
  const people = [0, FACES].flatMap((recast) =>
    styles.map((_, index) => recast + styles[(first + index) % styles.length]!),
  );
  return people.find((person) => !taken.has(person)) ?? people[0]!;
}

/**
 * Gives everyone in a room a face and a place and writes both in the book, so nobody changes or
 * moves when others come and go. Returns whether the book changed.
 */
export function castHelpers(input: {
  readonly book: CastBook;
  readonly leadPerson: number;
  /** In order of arrival. */
  readonly helpers: ReadonlyArray<string>;
  /** Helpers that left but may be asked back, whose faces a newcomer leaves alone. */
  readonly away: ReadonlyArray<string>;
  /** Places in view. Whoever has none steps into the first one that frees up. */
  readonly places: number;
  /** Always gets a place in view. */
  readonly front?: string | undefined;
}): boolean {
  const { book, front, helpers, places } = input;
  const seats = new Map<string, number>();
  const taken = new Set<number>();
  const sit = (key: string, place: number) => {
    seats.set(key, place);
    taken.add(place);
  };
  // Somebody asked back may find a newcomer in its old place, who sat down later and stays.
  const seated = [...book]
    .reverse()
    .filter(([key, { place }]) => place < places && helpers.includes(key));
  if (front !== undefined && !seated.some(([key]) => key === front)) {
    const full = new Set(seated.map(([, { place }]) => place));
    sit(front, Math.min(firstFree(full), places - 1));
  }
  for (const [key, { place }] of seated) {
    if (!taken.has(place)) sit(key, place);
  }
  for (const key of helpers) {
    if (seats.has(key)) continue;
    const place = firstFree(taken);
    const kept = book.get(key)?.place;
    // Beyond a room that got smaller, a place is kept for when there is space again.
    sit(key, place >= places && kept !== undefined && !taken.has(kept) ? kept : place);
  }

  const people = new Set([...helpers, ...input.away].flatMap((key) => book.get(key)?.person ?? []));
  let changed = false;
  for (const [key, place] of seats) {
    const part = book.get(key);
    if (part?.place === place) continue;
    const person = part?.person ?? castPerson(key, input.leadPerson, people);
    people.add(person);
    book.delete(key);
    book.set(key, { person, place });
    changed = true;
  }
  return changed;
}

export type CrewMember = {
  readonly key: string;
  /** Its thread, or where it has none, its task id, which only keeps it apart from the others. */
  readonly ref: ScopedThreadRef;
  readonly title: string | null;
  readonly place: number;
  readonly cast: LabCast;
  readonly state: "working" | "attention" | "failed" | "done";
  /** What a click opens. A helper that only its lead can hear has nothing to open. */
  readonly opens: "thread" | "remote" | "panel" | null;
  readonly remoteLabel: string | null;
  readonly result: string | null;
};

/** What following hand-overs needs to know about a room. */
type Room = {
  readonly key: string;
  /** Whether changes happen now, rather than being caught up on after a gap. */
  readonly live: boolean;
  readonly members: ReadonlyArray<Pick<CrewMember, "key" | "state">>;
};

export type HandOvers = {
  readonly room: string;
  readonly live: boolean;
  readonly present: ReadonlyArray<string>;
  /** Helpers with results to bring, the one on its way first. */
  readonly queue: ReadonlyArray<string>;
  readonly phase: "pack" | "bring" | "give";
  /** How many came before this one without a pause. */
  readonly turn: number;
};

export const NO_HAND_OVERS: HandOvers = {
  room: "",
  live: false,
  present: [],
  queue: [],
  phase: "pack",
  turn: 0,
};

const TURNS_IN_A_ROW = 3;
const sameKeys = (a: ReadonlyArray<string>, b: ReadonlyArray<string>) =>
  a.length === b.length && a.every((key, index) => key === b[index]);

/** Queues the helpers that completed while this room was in view. */
export function followRoom(before: HandOvers, room: Room): HandOvers {
  const present: string[] = [];
  const done: string[] = [];
  for (const { key, state } of room.members) (state === "done" ? done : present).push(key);
  const same = before.room === room.key;
  const finished =
    same && before.live && room.live ? done.filter((key) => before.present.includes(key)) : [];
  const queue = same ? [...before.queue.filter((key) => done.includes(key)), ...finished] : [];
  if (
    same &&
    before.live === room.live &&
    sameKeys(before.present, present) &&
    sameKeys(before.queue, queue)
  ) {
    return before;
  }
  const underWay = queue.length > 0 && queue[0] === before.queue[0];
  return {
    room: room.key,
    live: room.live,
    present,
    queue,
    phase: underWay ? before.phase : "pack",
    turn: queue.length > 0 ? before.turn : 0,
  };
}

/** How many leave together with the one speaking, so a big crew finishing at once stays short. */
export function speaksFor({ queue, turn }: HandOvers): number {
  return turn + 1 >= TURNS_IN_A_ROW ? Math.max(0, queue.length - 1) : 0;
}

export function nextBeat(state: HandOvers): HandOvers {
  if (state.phase === "pack") return { ...state, phase: "bring" };
  if (state.phase === "bring") return { ...state, phase: "give" };
  const queue = state.queue.slice(1 + speaksFor(state));
  return { ...state, queue, phase: "pack", turn: queue.length > 0 ? state.turn + 1 : 0 };
}

export function beatMs(state: HandOvers): number {
  if (state.phase === "pack") return 450;
  if (state.phase === "bring") return 900;
  return state.queue.length > 1 + speaksFor(state) ? 1900 : 3450;
}
