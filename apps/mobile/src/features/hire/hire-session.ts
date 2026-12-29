import {
  voiceInputBlocksSubmission,
  type VoiceInputErrorCode,
} from "@t3tools/client-runtime/voice-input";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import * as Atom from "effect/reactivity/Atom";

import type { MessageResolver } from "../../i18n/messages";
import type { TurnCommandMetadata } from "../../lib/commandMetadata";
import { appAtomRegistry } from "../../state/atom-registry";
import {
  createVoiceInputTarget,
  type VoiceInputSession,
  type VoiceInputTarget,
} from "../voice-input/voiceInputSession";
import type { HireDestination } from "./hire-destinations";
import { chooseProject } from "./hire-project";

/** What the scientist says when holding the button did not lead to a request. */
export type HireNote = "missed" | "ready" | "blocked" | "unheard" | "queued";

export interface Hire {
  /** The future thread's identity, shared with the scientist from the moment they pop in. */
  readonly metadata: TurnCommandMetadata;
  /** An ordinary new-chat draft. The words belong to it, so giving up on a hire never loses them. */
  readonly draftKey: string;
  readonly phase:
    /** iOS is asking for the microphone, which takes the touch away. */
    | "asking"
    | "listening"
    | "finishing"
    /** The words are final and the job is being handed over. */
    | "taking"
    /** The composer is opening with the draft. */
    | "drafting"
    | "telling"
    | "leaving";
  /** The microphone is live, so they can lean in and mean it. */
  readonly live: boolean;
  readonly words: string;
  readonly destinations: ReadonlyArray<HireDestination>;
  readonly index: number;
  /** Letting go starts a thread in the chosen project. Otherwise the composer opens with it. */
  readonly sure: boolean;
  /** The thumb chose the project, so nothing said afterwards moves it. */
  readonly picked: boolean;
  /** The thumb is far enough from the bar that letting go calls it off. */
  readonly away: boolean;
  readonly note: HireNote | null;
  /** Set once the thread is on its way through the outbox. */
  readonly threadKey: string | null;
}

export const hireAtom = Atom.make<Hire | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:hire"),
);

/** A hold this short was a slow tap: nothing can be said that fast once the microphone opens. */
const SLIP_MS = { live: 350, opening: 900 };
/** People let go on their last syllable; this keeps the end of it. */
const TAIL_MS = 220;
/** A transcript later than this arrives in the composer instead of holding everyone up. */
const PATIENCE_MS = 7_000;
/** A thread that cannot start by then opens as a draft. */
const START_TIMEOUT_MS = 4_000;
const NOTE_MS = { missed: 1_900, ready: 2_600, unheard: 2_400, blocked: 6_000, queued: 2_300 };
/** How long they wait to see their new thread in Chats before heading off regardless. */
const PLACED_MS = 4_600;
const EXIT_MS = 900;
/** A guess further down the list than this moves up, so sliding back past it stays possible. */
const NEAR_TOP = 2;

/** The hold in progress, from thumb down until its draft or thread has the words. */
interface Call {
  readonly draftKey: string;
  readonly hasUsual: boolean;
  readonly startedAt: number;
  liveAt: number | null;
  /** The project highlighted as the thumb let go, or null when nobody chose to let go. */
  released: string | null;
  slidFrom: number | null;
  /** The outbox is taking the request, so it can no longer fall back to the composer. */
  handing: boolean;
  /** Nothing said is worth keeping any more. */
  dropped: boolean;
  hangUp: () => void;
}

/** What a hold touches on the phone. */
export interface HireDependencies {
  /** Whether voice input is set up and usable. */
  readonly available: () => boolean;
  readonly voice: () => VoiceInputSession;
  readonly permission: Record<
    "read" | "request",
    () => Promise<{ readonly granted: boolean; readonly canAskAgain: boolean }>
  >;
  /** Calls back once the app is no longer in front, where iOS throws recordings away. */
  readonly onInactive: (listener: () => void) => () => void;
  readonly feel: (event: "held" | "row" | "edge" | "taken") => void;
  /** New chat's own project first, if it has one. */
  readonly readDestinations: (resolve: MessageResolver) => {
    readonly destinations: ReadonlyArray<HireDestination>;
    readonly hasUsual: boolean;
  };
  readonly drafts: {
    readonly create: (project: EnvironmentProject) => Pick<Hire, "draftKey" | "metadata">;
    readonly retarget: (draftKey: string, project: EnvironmentProject) => void;
    readonly read: (draftKey: string) => string;
    readonly write: VoiceWriter;
    readonly clear: (draftKey: string) => void;
    /** Changes when the draft is cleared, so a transcript never lands in what replaced it. */
    readonly generation: (draftKey: string) => number;
  };
}
type VoiceWriter = (
  draftKey: string,
  text: string,
  selection?: Parameters<VoiceInputTarget["commitDraft"]>[1],
) => void;

export function createHireSession({
  available,
  voice,
  permission,
  onInactive,
  feel,
  readDestinations,
  drafts,
}: HireDependencies) {
  let call: Call | null = null;
  let holding = false;
  let stage: { readonly open: (draftKey: string) => void; readonly shown: boolean } | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const read = () => appAtomRegistry.get(hireAtom);

  function patch(change: Partial<Hire>) {
    const hire = read();
    if (hire) appAtomRegistry.set(hireAtom, { ...hire, ...change });
  }

  function after(ms: number, run: () => void) {
    clearTimeout(timer);
    timer = setTimeout(run, ms);
  }

  const leave = () => {
    patch({ phase: "leaving" });
    after(EXIT_MS, () => appAtomRegistry.set(hireAtom, null));
  };

  /** Ends the hold with nothing to keep: the microphone stops and the draft goes. */
  function drop() {
    const ended = call;
    if (!ended) return;
    call = null;
    ended.dropped = true;
    ended.hangUp();
    voice().cancel(ended.draftKey);
    drafts.clear(ended.draftKey);
  }

  function tell(note: HireNote) {
    drop();
    patch({ phase: "telling", note });
    after(NOTE_MS[note], leave);
  }

  /** Ends the hold in the composer. A transcript still on its way lands there too. */
  function draft() {
    const ended = call;
    if (!ended || ended.handing) return;
    call = null;
    ended.hangUp();
    if (!stage?.shown) return leave();
    patch({ phase: "drafting", away: false });
    after(EXIT_MS, () => appAtomRegistry.set(hireAtom, null));
    stage.open(ended.draftKey);
  }

  function dismiss() {
    if (call) return;
    leave();
  }

  /** Points the hire, and its draft, at the project the words or the thumb chose. */
  function aim(change: Partial<Hire>) {
    const hire = read();
    if (!hire) return;
    const next = { ...hire, ...change };
    const before = hire.destinations[hire.index];
    const project = next.destinations[next.index]?.project;
    if (project && next.destinations[next.index] !== before)
      drafts.retarget(hire.draftKey, project);
    appAtomRegistry.set(hireAtom, next);
  }

  function hear(words: string, hasUsual: boolean) {
    const hire = read();
    if (!hire || hire.picked) return patch({ words });
    let { destinations } = hire;
    let { index, sure } = chooseProject(
      words,
      destinations.map((destination) => destination.title),
      hasUsual ? 0 : null,
    );
    if (index > NEAR_TOP) {
      const named = destinations[index]!;
      destinations = destinations.filter((destination) => destination !== named);
      destinations = [destinations[0]!, named, ...destinations.slice(1)];
      index = 1;
    }
    aim({ words, destinations, index, sure });
  }

  function canHire() {
    const phase = read()?.phase;
    return (
      call === null &&
      (phase === undefined || phase === "leaving" || phase === "telling") &&
      available() &&
      !voiceInputBlocksSubmission(voice().controller.currentState)
    );
  }

  function begin(resolve: MessageResolver) {
    holding = false;
    if (!canHire()) return;
    const { destinations, hasUsual } = readDestinations(resolve);
    const first = destinations[0];
    if (!first) return;
    clearTimeout(timer);
    holding = true;
    // Before the microphone opens: iOS mutes haptics while it records.
    feel("held");
    const { draftKey, metadata } = drafts.create(first.project);
    const started: Call = {
      draftKey,
      hasUsual,
      startedAt: performance.now(),
      liveAt: null,
      released: null,
      slidFrom: null,
      handing: false,
      dropped: false,
      hangUp: () => {},
    };
    call = started;
    appAtomRegistry.set(hireAtom, {
      metadata,
      draftKey,
      phase: "listening",
      live: false,
      words: "",
      destinations,
      index: 0,
      sure: hasUsual || destinations.length === 1,
      picked: false,
      away: false,
      note: null,
      threadKey: null,
    });
    void listen(started);
  }

  async function listen(mine: Call) {
    const current = await permission.read().catch(() => null);
    if (call !== mine) return;
    if (current && !current.granted) {
      if (!current.canAskAgain) return tell("blocked");
      // The prompt ends the hold, and speech before it was never heard. Ask, then start over.
      patch({ phase: "asking" });
      const answer = await permission.request().catch(() => null);
      if (call === mine) tell(answer?.granted ? "ready" : "blocked");
      return;
    }

    const { draftKey } = mine;
    const session = voice();
    let preview = "";
    let committed = false;
    const unsubscribe = session.subscribe(() => {
      const { state, ownerKey } = session.getSnapshot();
      if (ownerKey !== draftKey) return;
      if (state.phase === "recording" && call === mine && mine.liveAt === null) {
        mine.liveAt = performance.now();
        patch({ live: true });
      }
      if (state.phase !== "idle" && state.phase !== "error") return;
      unsubscribe();
      if (!committed && !mine.dropped)
        failed(mine, state.phase === "error" ? state.errorCode : undefined, preview);
    });
    const stopWatching = onInactive(interrupt);
    mine.hangUp = () => {
      stopWatching();
      session.setOwnerFocused(draftKey, false);
    };
    session.setOwnerFocused(draftKey, true);
    void session.start({
      ...createVoiceInputTarget(
        draftKey,
        () => drafts.read(draftKey),
        (text, selection) => {
          committed = true;
          drafts.write(draftKey, text, selection);
          if (call === mine) heard(mine, text);
        },
        () => {
          const end = drafts.read(draftKey).length;
          return { start: end, end };
        },
      ),
      readResetGeneration: () => drafts.generation(draftKey),
      open: () => stage?.open(draftKey),
      keepFailedRecording: true,
      onPaused: interrupt,
      onPreview: (text) => {
        if (call !== mine) return;
        preview = text;
        // A recognizer closes every pass with a full stop, mid-sentence or not.
        hear(text.trim().replace(/[.。]$/, ""), mine.hasUsual);
      },
    });
    if (session.ownerKey !== draftKey) {
      unsubscribe();
      if (call === mine) tell("unheard");
    }
  }

  /** The transcript is in the draft. Only a thumb that let go on this same project starts a thread. */
  function heard(mine: Call, words: string) {
    hear(words, mine.hasUsual);
    const hire = read();
    if (!hire?.sure || hire.destinations[hire.index]?.key !== mine.released) return draft();
    feel("taken");
    patch({ phase: "taking" });
    after(START_TIMEOUT_MS, draft);
  }

  function failed(mine: Call, code: VoiceInputErrorCode | undefined, preview: string) {
    const { draftKey } = mine;
    if (preview) {
      // The recording is gone, but these words were already on screen.
      voice().cancel(draftKey);
      if (!drafts.read(draftKey)) drafts.write(draftKey, preview);
      if (call === mine) draft();
      return;
    }
    if (call !== mine) return;
    if (code === "no-speech") tell("missed");
    else if (code === "microphone-blocked") tell("blocked");
    // The composer says what went wrong, and its microphone retries the recording it kept.
    else if (code && read()?.phase === "finishing") draft();
    else tell("unheard");
  }

  function steer(change: Pick<Hire, "away"> & { readonly rows: number }) {
    const hire = read();
    if (!call || hire?.phase !== "listening") return;
    if (hire.away !== change.away) feel("edge");
    if (change.rows === 0 && call.slidFrom === null) return patch({ away: change.away });
    call.slidFrom ??= hire.index;
    const index = Math.max(0, Math.min(hire.destinations.length - 1, call.slidFrom + change.rows));
    // Past either end the list waits there, so turning back takes hold at once.
    call.slidFrom = index - change.rows;
    if (index !== hire.index) feel("row");
    aim({ away: change.away, index, picked: true, sure: true });
  }

  function stopListening(mine: Call, wait: number) {
    const session = voice();
    patch({ phase: "finishing", away: false });
    const stop = () => {
      if (session.ownerKey === mine.draftKey) void session.controller.stop();
      after(PATIENCE_MS, draft);
    };
    if (wait > 0) after(wait, stop);
    else stop();
  }

  /** Something other than the thumb ended the hold. What was said becomes a draft, never a thread. */
  function interrupt() {
    const hire = read();
    if (!call || (hire?.phase !== "listening" && hire?.phase !== "finishing")) return;
    if (hire.away) return callOff();
    const session = voice();
    if (session.controller.currentState.phase === "transcribing") return;
    if (call.liveAt === null) return tell("missed");
    call.released = null;
    stopListening(call, 0);
  }

  function callOff() {
    drop();
    leave();
  }

  /** Letting go takes the job, unless the thumb slid away or never meant to hold. */
  function release(interrupted: boolean): "tap" | "held" {
    // The button gave up this touch for a hold, so one that never began still opens New chat.
    if (!holding) return interrupted ? "held" : "tap";
    holding = false;
    const hire = read();
    if (!call || hire?.phase !== "listening") return "held";
    if (hire.away) {
      callOff();
      return "held";
    }
    if (interrupted) {
      interrupt();
      return "held";
    }
    const now = performance.now();
    const slipped =
      call.liveAt === null
        ? now - call.startedAt < SLIP_MS.opening
        : now - call.liveAt < SLIP_MS.live;
    if (!hire.words && slipped) {
      callOff();
      return "tap";
    }
    if (call.liveAt === null) {
      tell("missed");
      return "held";
    }
    call.released = hire.destinations[hire.index]!.key;
    stopListening(call, TAIL_MS);
    return "held";
  }

  /** Claims the request for the outbox. False once it has fallen back to the composer. */
  function handOver(draftKey: string): boolean {
    if (call?.draftKey !== draftKey || call.handing || read()?.phase !== "taking") return false;
    clearTimeout(timer);
    call.handing = true;
    return true;
  }

  /** The outbox has the request, so the scientist goes by the new thread's key from here on. */
  function handedOver(threadKey: string, queued: boolean) {
    patch({ threadKey });
    drop();
    if (queued) tell("queued");
    else after(PLACED_MS, leave);
  }

  /** The request could not go out. Its words wait in the composer. */
  function keepAsDraft() {
    if (call) call.handing = false;
    draft();
  }

  function finish() {
    if (read()?.phase === "taking") leave();
  }

  /** What can open a draft, and whether Chats is still there to open it over. */
  function connectStage(open: (draftKey: string) => void, shown: boolean) {
    stage = { open, shown };
    return () => {
      stage = null;
      interrupt();
    };
  }

  return {
    begin,
    steer,
    release,
    dismiss,
    handOver,
    handedOver,
    keepAsDraft,
    finish,
    connectStage,
  };
}
