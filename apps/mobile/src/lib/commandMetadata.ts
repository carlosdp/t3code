import * as Atom from "effect/reactivity/Atom";
import { uuidv4 } from "./uuid";

export interface TurnCommandMetadata {
  readonly commandId: string;
  readonly messageId: string;
  readonly threadId: string;
  readonly createdAt: string;
}

export function makeTurnCommandMetadata(): TurnCommandMetadata {
  return {
    commandId: uuidv4(),
    messageId: uuidv4(),
    threadId: uuidv4(),
    createdAt: new Date().toISOString(),
  };
}

// The composer and scientist share the future thread identity from the start of each draft.
export const draftCommandMetadata = Atom.family((_flowKey: string) =>
  Atom.make(makeTurnCommandMetadata).pipe(Atom.withLabel("mobile:draft-command")),
);

export function makeQueuedMessageMetadata(): Omit<TurnCommandMetadata, "threadId"> {
  return {
    commandId: uuidv4(),
    messageId: uuidv4(),
    createdAt: new Date().toISOString(),
  };
}
