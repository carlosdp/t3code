import { parseThreadKey, threadKey } from "@t3tools/client-runtime/state/entities";
import {
  formatSubagentDisplayTitle,
  subagentCardDetail,
} from "@t3tools/client-runtime/state/subagent-display";
import { promptTitle } from "@t3tools/client-runtime/state/subagentRuntime";
import {
  deriveThreadSubagentsOverview,
  type ThreadSubagentOverviewRow,
} from "@t3tools/client-runtime/state/thread-subagents";
import { subagentRequest } from "@t3tools/client-runtime/state/threads";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { leadAvatar } from "@t3tools/shared/leadAvatar";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import * as Atom from "effect/reactivity/Atom";

import { readLocalStorageValue, writeLocalStorageValue } from "~/hooks/useLocalStorage";
import { reopenedRemoteTasksAtom } from "~/state/entities";
import { environmentShell } from "~/state/shell";
import { environmentThreadDetails, environmentThreadShells } from "~/state/threads";
import { type CastBook, castHelpers, type CrewMember } from "./crew.logic";
import type { LabCast } from "./DesktopLab";
import type { LabSlot } from "./lab-scene";
import { formatThoughtText, labPose, selectLabStatus } from "./LabThought";

/** Columns, rows and row height of the crew's standing room beside the open conversation. */
export type CrewRoom = `${number}x${number}x${number}`;

export type LabCrew = {
  readonly key: string;
  readonly ref: ScopedThreadRef;
  readonly live: boolean;
  /** Whether the helpers in the room work for the agent you talk to. */
  readonly leads: boolean;
  /** Set when the agent you talk to is a helper itself. */
  readonly heroCast: LabCast | null;
  /** Where a helper can step up to the lead. */
  readonly openSide: "left" | "right";
  /** The lead of the agent you talk to, which stands among the others. */
  readonly wayBack: {
    readonly ref: ScopedThreadRef;
    readonly title: string;
    readonly cast: LabCast | null;
    readonly pose: LabSlot["state"];
    readonly place: number;
  } | null;
  /** How many places are for people. The last one in view goes to the count of the others. */
  readonly places: number;
  readonly members: ReadonlyArray<CrewMember>;
};

type Get = Atom.AtomContext;
type Helper = Omit<CrewMember, "place" | "cast"> & { readonly arrived: number };

const FACES = 6;
/** The headset lead, the only one whose robot floats on the left. */
const ROBOT_LEFT_FACE = 4;
const DEEPEST_CREW = 8;

const BOOK_STORAGE_KEY = "t3code:lab-crew:v1";
const BOOK_SIZE = 120;
const StoredBook = Schema.Array(Schema.Tuple([Schema.String, Schema.Number, Schema.Number]));
let openBook: CastBook | undefined;

function readBook(): CastBook {
  openBook ??= new Map(
    readLocalStorageValue(BOOK_STORAGE_KEY, [], StoredBook).map(([key, person, place]) => [
      key,
      { person, place },
    ]),
  );
  return openBook;
}

function keepBook(book: CastBook) {
  for (const key of book.keys()) {
    if (book.size <= BOOK_SIZE) break;
    book.delete(key);
  }
  writeLocalStorageValue(
    BOOK_STORAGE_KEY,
    Array.from(book, ([key, { person, place }]) => [key, person, place] as const),
    [],
    StoredBook,
  );
}

export const crewRoomAtom = Atom.make<CrewRoom>("0x0x0").pipe(
  Atom.keepAlive,
  Atom.withLabel("labs-crew-room"),
);

// What the server writes around a result: that another model ran, and that nothing was reported.
const RESULT_NOTES =
  /^(?:Requested model [^\n]+; the provider reported running [^\n]+\n+)?(?:Child task completed without an assistant result\.)?/;

const crewCellsAtom = Atom.make((get) => {
  const [columns = 0, rows = 0] = get(crewRoomAtom).split("x").map(Number);
  // Without a room in view, places are only remembered for the next one.
  return columns * rows || Number.POSITIVE_INFINITY;
}).pipe(Atom.withLabel("labs-crew-cells"));

/** The side of a lead that its robot leaves free. */
export const openSideOf = (lead: ScopedThreadRef) =>
  leadAvatar(lead.threadId) % FACES === ROBOT_LEFT_FACE ? "right" : "left";

const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

const shellOf = (get: Get, ref: ScopedThreadRef) =>
  get(environmentThreadShells.quietThreadShellAtom(ref));

/** The agent this one works for, on this environment or the one that delegated the task. */
function leadOf(get: Get, ref: ScopedThreadRef, open = false): ScopedThreadRef | null {
  const thread =
    shellOf(get, ref) ??
    (open ? get(environmentThreadDetails.quietThreadAtom(ref))?.projection.thread : null);
  if (!thread) return null;
  const { parentThreadId, relationshipToParent } = thread.lineage;
  if (relationshipToParent === "subagent" && parentThreadId !== null) {
    return { environmentId: ref.environmentId, threadId: parentThreadId };
  }
  const from = thread.delegatedFrom;
  return from && get(environmentThreadShells.delegatedUnderParentAtom).has(threadKey(ref))
    ? { environmentId: from.environmentId, threadId: from.threadId }
    : null;
}

/** Everyone under one lead wears its team's color, however deep the crew goes. */
function teamOf(get: Get, ref: ScopedThreadRef): number {
  let top = ref;
  for (let depth = 0; depth < DEEPEST_CREW; depth += 1) {
    const lead = leadOf(get, top);
    if (lead === null) break;
    top = lead;
  }
  return Math.floor(leadAvatar(top.threadId) / FACES);
}

function stateOf(
  get: Get,
  lead: ScopedThreadRef,
  row: ThreadSubagentOverviewRow,
  ref: ScopedThreadRef,
) {
  const shell = shellOf(get, ref);
  const status = selectLabStatus(shell);
  const working = row.subtreeActive || row.rawSubagent?.parked === true;
  if (
    status === "limited" ||
    (shell !== null && subagentRequest(shell.source) !== null) ||
    (working && status !== "failed" && labPose(status) === "attention")
  ) {
    return "attention";
  }
  if (working) return "working";
  if (row.status === "completed") return "done";
  if (row.status !== "failed") return null;
  // A failure stands until the lead has had a turn to deal with it.
  const leadShell = shellOf(get, lead);
  const answered = leadShell?.source.latestRunCompletedAt;
  return leadShell?.runtime?.status === "running" ||
    !answered ||
    !row.completedAt ||
    DateTime.toEpochMillis(row.completedAt) >= DateTime.toEpochMillis(answered)
    ? "failed"
    : null;
}

/** `open` reads the lead's own record of its helpers, which only an open thread has loaded. */
function helpersOf(get: Get, lead: ScopedThreadRef, open: boolean): Helper[] {
  const { environmentId } = lead;
  const hidden = get(environmentThreadShells.hiddenThreadKeysAtom);
  const { rows } = deriveThreadSubagentsOverview({
    currentThreadId: lead.threadId,
    projection: open ? get(environmentThreadDetails.subagentsSourceAtom(lead)) : null,
    shells: get(environmentThreadShells.descendantSubagentsAtom(lead)),
    reopenedRemoteTaskIds: open ? get(reopenedRemoteTasksAtom(lead)) : undefined,
    isThreadHidden: (threadId) => hidden.has(threadKey({ environmentId, threadId })),
  });
  const helpers: Helper[] = [];
  for (const row of rows) {
    if (row.depth > 0) continue;
    const { subagent, childShell, childThreadId } = row;
    const remote = subagent?.remoteChild;
    const ref = remote
      ? { environmentId: remote.environmentId, threadId: remote.threadId }
      : { environmentId, threadId: childThreadId ?? ThreadId.make(subagent?.id ?? row.key) };
    const state = stateOf(get, lead, row, ref);
    if (state === null) continue;
    const title = [
      row.workflowGroup?.workflow.workflowName,
      childShell?.title ?? shellOf(get, ref)?.title,
      subagent?.title,
      subagent && promptTitle(subagent.prompt),
    ].find((text) => text?.trim());
    const arrived = childShell?.createdAt ?? subagent?.startedAt;
    helpers.push({
      key: threadKey(ref),
      ref,
      title: title ? formatSubagentDisplayTitle(title) : null,
      state,
      opens: remote ? "remote" : childThreadId ? "thread" : row.workflowGroup ? "panel" : null,
      remoteLabel: remote?.label ?? null,
      result:
        state === "done"
          ? (formatThoughtText(
              subagentCardDetail(subagent?.result?.replace(RESULT_NOTES, "")) ?? "",
            ) ?? null)
          : null,
      arrived: arrived ? DateTime.toEpochMillis(arrived) : Number.POSITIVE_INFINITY,
    });
  }
  return helpers.toSorted((a, b) => a.arrived - b.arrived || (a.key < b.key ? -1 : 1));
}

/** Casts the helpers in a lead's room and returns it with everyone's face and place. */
function castRoom(
  get: Get,
  lead: ScopedThreadRef,
  helpers: ReadonlyArray<Helper>,
  guest?: string,
  leadPerson = leadAvatar(lead.threadId) % FACES,
) {
  const book = readBook();
  const present = helpers.filter(({ key, state }) => state !== "done" && key !== guest);
  // Whoever has the stage keeps its place in the room, and its lead stands there meanwhile.
  const inRoom = [...(guest === undefined ? [] : [guest]), ...present.map(({ key }) => key)];
  const cells = get(crewCellsAtom);
  const places = inRoom.length > cells ? Math.max(guest === undefined ? 0 : 1, cells - 1) : cells;
  const away = helpers.flatMap(({ key, state }) => (state === "done" ? key : []));
  if (castHelpers({ book, leadPerson, helpers: inRoom, away, places, front: guest })) {
    keepBook(book);
  }
  const team = teamOf(get, lead);
  const castOf = (key: string): LabCast => ({
    avatar: team * 2 * FACES + (book.get(key)?.person ?? 0),
    helper: true,
  });
  const members = helpers.flatMap(({ arrived: _arrived, ...helper }): CrewMember[] => {
    const part = book.get(helper.key);
    // A helper that finished before anyone saw it work never enters the room.
    return part ? [{ ...helper, place: part.place, cast: castOf(helper.key) }] : [];
  });
  return { places, members, castOf, placeOf: (key: string) => book.get(key)?.place ?? 0 };
}

const crewAtomFamily = Atom.family((key: string) => {
  const own = parseThreadKey(key);
  return Atom.make((get): LabCrew => {
    const { environmentId } = own;
    const live =
      get(environmentShell.statusAtom(environmentId)) === "live" &&
      get(environmentThreadDetails.statusAtom(own)) === "live";
    const lead = leadOf(get, own, true);
    const helpers = helpersOf(get, own, true);
    if (lead === null) {
      const { places, members } = castRoom(get, own, helpers);
      return {
        key,
        ref: own,
        live,
        leads: true,
        heroCast: null,
        openSide: openSideOf(own),
        wayBack: null,
        places,
        members,
      };
    }

    const above = leadOf(get, lead);
    const others = castRoom(get, lead, helpersOf(get, lead, false), key);
    const heroCast = others.castOf(key);
    const leadShell = shellOf(get, lead);
    const leadKey = threadKey(lead);
    const wayBack = leadShell && {
      ref: lead,
      title: formatSubagentDisplayTitle(leadShell.title),
      pose: labPose(selectLabStatus(leadShell)),
      cast:
        above === null
          ? null
          : castRoom(get, above, helpersOf(get, above, false), leadKey).castOf(leadKey),
    };
    // A helper that has its own crew shows them. Otherwise it is among the others it works with.
    if (!helpers.some(({ state }) => state !== "done")) {
      return {
        key,
        ref: own,
        live,
        leads: false,
        heroCast,
        openSide: "left",
        wayBack: wayBack && { ...wayBack, place: others.placeOf(key) },
        places: others.places,
        members: others.members.filter((member) => member.key !== key && member.state !== "done"),
      };
    }
    const back = `${key}<`;
    const crew = castRoom(get, own, helpers, back, heroCast.avatar % (2 * FACES));
    return {
      key,
      ref: own,
      live,
      leads: true,
      heroCast,
      openSide: "left",
      wayBack: wayBack && { ...wayBack, place: crew.placeOf(back) },
      places: crew.places,
      members: crew.members,
    };
  }).pipe(Atom.withEquality(sameJson), Atom.setIdleTTL(0), Atom.withLabel(`labs-crew:${key}`));
});

/** The room of the open conversation. It reads the thread's detail, so only an open thread has one. */
export const labCrewAtom = (ref: ScopedThreadRef) => crewAtomFamily(threadKey(ref));

export type RowHelper = Pick<CrewMember, "key" | "ref" | "cast" | "state" | "place">;

const atWork = (members: ReadonlyArray<CrewMember>): ReadonlyArray<RowHelper> =>
  members.flatMap(({ key, ref, cast, state, place }) =>
    state === "done" ? [] : [{ key, ref, cast, state, place }],
  );

const rowCrewAtomFamily = Atom.family((key: string) => {
  const lead = parseThreadKey(key);
  return Atom.make((get) => atWork(castRoom(get, lead, helpersOf(get, lead, false)).members)).pipe(
    Atom.withEquality(sameJson),
    Atom.withLabel(`labs-row-crew:${key}`),
  );
});

const openRowCrewAtomFamily = Atom.family((key: string) =>
  Atom.make((get) => atWork(get(crewAtomFamily(key)).members)).pipe(
    Atom.withEquality(sameJson),
    Atom.setIdleTTL(0),
    Atom.withLabel(`labs-open-row-crew:${key}`),
  ),
);

/**
 * The helpers at work for a lead in the sidebar, from the thread list alone. An open lead has a
 * room as well, whose record can be a moment ahead of the list, so its row follows the room.
 */
export const labRowCrewAtom = (ref: ScopedThreadRef, isOpen: boolean) =>
  (isOpen ? openRowCrewAtomFamily : rowCrewAtomFamily)(threadKey(ref));
