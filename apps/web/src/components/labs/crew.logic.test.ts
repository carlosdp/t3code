import { describe, expect, it } from "vite-plus/test";

import {
  type CastBook,
  castHelpers,
  followRoom,
  type HandOvers,
  nextBeat,
  NO_HAND_OVERS,
  speaksFor,
} from "./crew.logic";

describe("castHelpers", () => {
  const cast = (book: CastBook, helpers: string[], places = 6) => {
    castHelpers({ book, leadPerson: 0, helpers, away: [...book.keys()], places });
    return Object.fromEntries(helpers.map((key) => [key, book.get(key)!]));
  };

  it("keeps faces and places while others come, go, come back and reload", () => {
    let book: CastBook = new Map();
    const first = cast(book, ["a", "b", "c"]);
    expect(new Set(Object.values(first).map(({ person }) => person)).size).toBe(3);
    expect(Object.values(first).map(({ place }) => place)).toEqual([0, 1, 2]);

    // `a` left, and a reload no longer lists it.
    book = new Map(JSON.parse(JSON.stringify([...book])));
    const later = cast(book, ["b", "c", "d"]);
    expect(later).toMatchObject({ b: first.b, c: first.c, d: { place: 0 } });
    expect(later.d!.person).not.toBe(first.a!.person);

    const back = cast(book, ["a", "b", "c", "d"]);
    expect(back).toMatchObject({ ...later, a: { person: first.a!.person, place: 3 } });
  });

  it("moves somebody out of view into a free place without moving the rest", () => {
    const book: CastBook = new Map();
    cast(book, ["a", "b", "c", "d"], 2);
    const next = cast(book, ["b", "c", "d"], 2);
    expect(next).toMatchObject({ b: { place: 1 }, c: { place: 0 }, d: { place: 3 } });
    // The window grows again.
    expect(cast(book, ["b", "c", "d"])).toEqual(next);
  });
});

describe("followRoom", () => {
  type State = "working" | "attention" | "failed" | "done";
  const room = (states: Record<string, State>, live = true, key = "lead") => ({
    key,
    live,
    members: Object.entries(states).map(([member, state]) => ({ key: member, state })),
  });
  const follow = (...rooms: ReturnType<typeof room>[]) =>
    rooms.reduce<HandOvers>(followRoom, NO_HAND_OVERS).queue;

  it("only brings work that was finished in view", () => {
    expect(follow(room({ a: "working" }), room({ a: "done" }))).toEqual(["a"]);
    // Finished before the thread was opened, while disconnected, or in another room.
    expect(follow(room({ a: "done" }))).toEqual([]);
    expect(
      follow(room({ a: "working" }), room({ a: "working" }, false), room({ a: "done" })),
    ).toEqual([]);
    expect(follow(room({ a: "working" }), room({ a: "done" }, true, "other"))).toEqual([]);
    // Cancelled, failed, or asked back before its turn came.
    expect(follow(room({ a: "working" }), room({}))).toEqual([]);
    expect(follow(room({ a: "working" }), room({ a: "failed" }))).toEqual([]);
    expect(follow(room({ a: "working" }), room({ a: "done" }), room({ a: "working" }))).toEqual([]);
  });

  it("lets the third helper speak for everyone still waiting", () => {
    const keys = ["a", "b", "c", "d", "e"];
    const all = (state: State) => room(Object.fromEntries(keys.map((key) => [key, state])));
    let state = [all("working"), all("done")].reduce<HandOvers>(followRoom, NO_HAND_OVERS);
    const speakers: [string, number][] = [];
    while (state.queue.length > 0) {
      if (state.phase === "give") speakers.push([state.queue[0]!, speaksFor(state)]);
      state = nextBeat(state);
    }
    expect(speakers).toEqual([
      ["a", 0],
      ["b", 0],
      ["c", 2],
    ]);
  });
});
