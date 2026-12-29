import { VoiceTranscriptionError } from "@t3tools/client-runtime/voice-input";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { resetVoiceInputGlobalsForTests } from "../../../../../packages/client-runtime/src/voice-input/controller";
import type { MessageResolver } from "../../i18n/messages";
import type { VoicePreview } from "../../native/voicePreview";
import { appAtomRegistry } from "../../state/atom-registry";
import { VoiceInputSession } from "../voice-input/voiceInputSession";
import { createHireSession, hireAtom } from "./hire-session";

const destinations = ["Garden Planner", "Weather Kiosk"].map((title) => ({
  key: title,
  title,
  machine: null,
  project: {
    environmentId: EnvironmentId.make("home"),
    id: ProjectId.make(title),
    title,
  } as EnvironmentProject,
}));
const settle = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
const failure = () =>
  new VoiceTranscriptionError({ code: "transcription-failed", message: "No words" });

/** A held New chat button with a live microphone, up to whatever ends it. */
async function hold(permission = { granted: true, canAskAgain: true }) {
  let preview: VoicePreview | undefined;
  let transcript = Promise.withResolvers<string>();
  const recorder = {
    uri: "file:///voice.wav",
    prepareToRecordAsync: async () => {},
    record: vi.fn(() => void (mic.open = true)),
    stop: vi.fn(async () => void (mic.open = false)),
  };
  const mic = { open: false, taken: false };
  const session = new VoiceInputSession({
    recorder,
    canStart: () => true,
    getTranscriber: () => ({
      prepare: async (options) => {
        preview = options.preview;
        return { locale: "en-US", transcribe: () => transcript.promise };
      },
    }),
    requestPermission: async () => ({ granted: true, canAskAgain: true }),
    configureRecording: async () => {},
    releaseRecording: async () => {},
    deleteRecording: () => {},
    sampleRecording: () => (mic.taken ? null : { durationMillis: 1_000, metering: -20 }),
    publishAudioLevels: () => {},
    keepAwake: () => () => {},
  });
  const drafts = new Map<string, string>();
  const leaveApp = vi.fn<() => void>();
  const hire = createHireSession({
    available: () => true,
    voice: () => session,
    permission: {
      read: async () => permission,
      request: async () => ({ granted: true, canAskAgain: true }),
    },
    onInactive: (listener) => {
      leaveApp.mockImplementation(listener);
      return () => leaveApp.mockReset();
    },
    feel: () => {},
    readDestinations: () => ({ destinations, hasUsual: true }),
    drafts: {
      create: () => {
        drafts.set("draft", "");
        const metadata = { commandId: "c", messageId: "m", threadId: "t", createdAt: "" };
        return { draftKey: "draft", metadata };
      },
      retarget: () => {},
      read: (key) => drafts.get(key) ?? "",
      write: (key, text) => void drafts.set(key, text),
      clear: (key) => void drafts.delete(key),
      generation: () => 0,
    },
  });
  const opened = vi.fn();
  const disconnect = hire.connectStage(opened, true);
  hire.begin(((message: unknown) => message) as MessageResolver);
  await settle(1_000);
  return {
    mic,
    recorder,
    session,
    hire,
    leaveApp,
    opened,
    disconnect,
    hear: (words: string) => preview!.onText(words),
    transcribe: async (words: string | Error) => {
      if (typeof words === "string") transcript.resolve(words);
      else transcript.reject(words);
      await settle();
      transcript = Promise.withResolvers();
    },
    result: () => ({
      phase: appAtomRegistry.get(hireAtom)?.phase,
      note: appAtomRegistry.get(hireAtom)?.note ?? null,
      words: drafts.get("draft"),
      opened: opened.mock.calls.length > 0,
    }),
  };
}
type Held = Awaited<ReturnType<typeof hold>>;

describe("holding New chat", () => {
  beforeEach(() => {
    resetVoiceInputGlobalsForTests();
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    appAtomRegistry.set(hireAtom, null);
  });

  const starts = { phase: "taking", opened: false } as const;
  const opens = { phase: "drafting", opened: true } as const;
  const release = async (held: Held) => {
    held.hire.release(false);
    await settle(300);
    expect(held.mic.open).toBe(false);
  };
  it.each<[string, (held: Held) => Promise<void>, Partial<ReturnType<Held["result"]>>]>([
    [
      "waits for the last words, then starts in the project shown",
      async (held) => {
        held.hear("add a frost");
        await release(held);
        await held.transcribe("Add a frost warning.");
      },
      { ...starts, words: "Add a frost warning." },
    ],
    [
      "asks when the last words name another project than the one shown",
      async (held) => {
        held.hear("add a frost");
        await release(held);
        await held.transcribe("Add a frost warning to Weather Kiosk.");
      },
      { ...opens, words: "Add a frost warning to Weather Kiosk." },
    ],
    [
      "keeps the thumb's project whatever is said",
      async (held) => {
        held.hire.steer({ rows: 1, away: false });
        await release(held);
        await held.transcribe("Add a frost warning to Garden Planner.");
      },
      { ...starts, words: "Add a frost warning to Garden Planner." },
    ],
    [
      "drops everything when the thumb slides away",
      async (held) => {
        held.hear("add a frost");
        held.hire.steer({ rows: 0, away: true });
        held.hire.release(false);
        await settle();
      },
      { phase: "leaving", words: undefined, opened: false },
    ],
    [
      "keeps the words when a call takes the microphone",
      async (held) => {
        held.mic.taken = true;
        await settle(500);
        held.hire.release(true);
        await held.transcribe("Add a frost warning.");
      },
      { ...opens, words: "Add a frost warning." },
    ],
    [
      "keeps the words when the app is left",
      async (held) => {
        held.leaveApp();
        await settle();
        await held.transcribe("Add a frost warning.");
      },
      { ...opens, words: "Add a frost warning." },
    ],
    [
      "keeps the words when Chats goes away",
      async (held) => {
        held.disconnect();
        await settle();
        await held.transcribe("Add a frost warning.");
      },
      { phase: "leaving", words: "Add a frost warning.", opened: false },
    ],
    [
      "falls back to the words on screen when the transcript fails",
      async (held) => {
        held.hear("Add a frost warning");
        await release(held);
        await held.transcribe(failure());
      },
      { ...opens, words: "Add a frost warning" },
    ],
    [
      "opens the composer to retry a recording nobody has read yet",
      async (held) => {
        await release(held);
        await held.transcribe(failure());
        void held.session.retry();
        await settle();
        await held.transcribe("Add a frost warning.");
        expect(held.recorder.record).toHaveBeenCalledOnce();
      },
      { ...opens, words: "Add a frost warning." },
    ],
    [
      "opens the composer first when the transcript is late",
      async (held) => {
        await release(held);
        await settle(7_000);
        expect(held.opened).toHaveBeenCalled();
        await held.transcribe("Add a frost warning.");
      },
      { opened: true, words: "Add a frost warning." },
    ],
    [
      "opens the composer when the thread does not start",
      async (held) => {
        await release(held);
        await held.transcribe("Add a frost warning.");
        await settle(4_000);
      },
      { ...opens, words: "Add a frost warning." },
    ],
    [
      "says so after silence",
      async (held) => {
        await release(held);
        await held.transcribe("");
      },
      { phase: "telling", note: "missed", words: undefined, opened: false },
    ],
  ])("%s", async (_, end, expected) => {
    const held = await hold();
    expect(held.mic.open).toBe(true);
    await end(held);
    expect(held.mic.open).toBe(false);
    expect(held.result()).toMatchObject(expected);
  });

  it("asks for the microphone before listening, and never records behind the prompt", async () => {
    const held = await hold({ granted: false, canAskAgain: true });
    expect(held.recorder.record).not.toHaveBeenCalled();
    expect(held.result()).toMatchObject({ phase: "telling", note: "ready", opened: false });
  });
});
