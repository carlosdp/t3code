import type {
  PreparedVoiceTranscription,
  VoiceTranscriptionOptions,
} from "@t3tools/client-runtime/voice-input";
import { File, FileMode, Paths } from "expo-file-system";

/** The words so far, offered while they are being spoken. The finished transcript replaces them. */
export interface VoicePreview {
  /** Aborts as recording ends, so passes over the unfinished file stop and make way. */
  readonly signal: AbortSignal;
  readonly onText: (text: string) => void;
}

/** Only on-device iOS speech can preview; every other transcriber ignores the request. */
export interface PreviewableVoiceTranscriber {
  prepare(
    options: VoiceTranscriptionOptions & { readonly preview?: VoicePreview },
  ): Promise<PreparedVoiceTranscription>;
}

const SAMPLE_RATE = 16_000;
const BYTES_PER_SECOND = SAMPLE_RATE * 2;
const REST_MS = 350;
/** The analyzer needs a moment of sound before it can name a word. */
const SHORTEST_BYTES = 0.35 * BYTES_PER_SECOND;
/** Past this, the speech up to its last pause is settled and not read again. */
const LONGEST_BYTES = 12 * BYTES_PER_SECOND;
const PAUSE_SAMPLES = 0.16 * SAMPLE_RATE;

/**
 * Transcribes a wave file while the recorder is still writing it, until the preview's signal
 * aborts. Each pass covers only recent speech, so a long recording costs no more than a short one.
 * Nothing here can fail a recording: the finished file is transcribed on its own afterwards.
 */
export async function previewRecording(
  uri: string,
  transcribe: (uri: string) => Promise<string>,
  { signal, onText }: VoicePreview,
): Promise<void> {
  let start: number | null = null;
  let settled = "";
  let rest = REST_MS;
  while (await rested(rest, signal)) {
    const startedAt = performance.now();
    try {
      start ??= await findSamples(uri);
      const samples = start === null ? null : await readFrom(uri, start);
      if (start === null || samples === null || samples.byteLength < SHORTEST_BYTES) continue;
      const pause = samples.byteLength > LONGEST_BYTES ? lastPause(samples) : null;
      const text = await transcribeSamples(
        pause === null ? samples : samples.subarray(0, pause),
        transcribe,
      );
      if (pause !== null) {
        start += pause;
        settled = join(settled, text);
        rest = 0;
        continue;
      }
      if (!signal.aborted) onText(join(settled, text));
    } catch {
      // Words stop appearing for a pass; the recording goes on.
    }
    rest = Math.min(1_500, Math.max(REST_MS, performance.now() - startedAt));
  }
}

const join = (settled: string, text: string) => [settled, text.trim()].filter(Boolean).join(" ");

function rested(ms: number, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false);
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve(!signal.aborted);
    };
    const timer = setTimeout(finish, ms);
    signal.addEventListener("abort", finish, { once: true });
  });
}

/**
 * Where a wave file's samples begin, or null while its header is still being written. Samples in
 * any other format would be misread as speech nobody said, so those are left alone too.
 */
async function findSamples(uri: string): Promise<number | null> {
  const head = await read(uri, 0, 8_192);
  if (head.byteLength < 12 || tagAt(head, 0) !== "RIFF") return null;
  const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
  let readable = false;
  // iOS pads the header with a filler chunk, so the samples are not at the usual 44 bytes.
  for (let at = 12; at + 8 <= head.byteLength;) {
    const tag = tagAt(head, at);
    if (tag === "data") return readable ? at + 8 : null;
    if (tag === "fmt " && at + 24 <= head.byteLength)
      readable =
        view.getUint16(at + 10, true) === 1 &&
        view.getUint32(at + 12, true) === SAMPLE_RATE &&
        view.getUint16(at + 22, true) === 16;
    const size = view.getUint32(at + 4, true);
    at += 8 + size + (size % 2);
  }
  return null;
}

async function readFrom(uri: string, start: number) {
  const size = new File(uri).size ?? 0;
  // One pass over the limit is enough to find a pause to settle at.
  const length = Math.min(size - start, LONGEST_BYTES * 1.5) & ~1;
  return length > 0 ? read(uri, start, length) : null;
}

async function read(uri: string, start: number, length: number) {
  const handle = new File(uri).open(FileMode.ReadOnly);
  try {
    handle.offset = start;
    return await handle.readBytes(length);
  } finally {
    handle.close();
  }
}

const tagAt = (bytes: Uint8Array, at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));

/** The quietest moment of the second half, where cutting does not split a word. */
function lastPause(samples: Uint8Array): number {
  const view = new DataView(samples.buffer, samples.byteOffset, samples.byteLength);
  const total = samples.byteLength / 2;
  let quietest = total;
  let lowest = Number.POSITIVE_INFINITY;
  for (let from = Math.floor(total / 2); from + PAUSE_SAMPLES <= total; from += PAUSE_SAMPLES) {
    let energy = 0;
    // Every eighth sample is plenty to tell speech from silence.
    for (let at = from; at < from + PAUSE_SAMPLES; at += 8)
      energy += Math.abs(view.getInt16(at * 2, true));
    if (energy > lowest) continue;
    lowest = energy;
    quietest = from + PAUSE_SAMPLES / 2;
  }
  return quietest * 2;
}

/** A recorder writes a wave file's length only when it closes it, and readers trust that length. */
async function transcribeSamples(
  samples: Uint8Array,
  transcribe: (uri: string) => Promise<string>,
) {
  const wave = new Uint8Array(44 + samples.byteLength);
  const view = new DataView(wave.buffer);
  const tag = (at: number, text: string) => {
    for (let index = 0; index < text.length; index++) wave[at + index] = text.charCodeAt(index);
  };
  tag(0, "RIFF");
  view.setUint32(4, wave.byteLength - 8, true);
  tag(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, SAMPLE_RATE, true);
  view.setUint32(28, BYTES_PER_SECOND, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  tag(36, "data");
  view.setUint32(40, samples.byteLength, true);
  wave.set(samples, 44);
  const copy = new File(Paths.cache, `voice-preview-${Date.now()}.wav`);
  copy.write(wave);
  try {
    return await transcribe(copy.uri);
  } finally {
    copy.delete();
  }
}
