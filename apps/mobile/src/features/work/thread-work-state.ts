import { useAtomValue } from "@effect/atom-react";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import * as Atom from "effect/reactivity/Atom";

import { appAtomRegistry } from "../../state/atom-registry";
import { environmentThreadDetails } from "../../state/threads";
import { deriveThreadWork, type ThreadWork, type WorkPick, type WorkResult } from "./thread-work";

const threadWorkAtom = Atom.family((environmentId: ScopedThreadRef["environmentId"]) =>
  Atom.family((threadId: ScopedThreadRef["threadId"]) => {
    let previous: { readonly work: ThreadWork | null; readonly key: string } | null = null;
    return Atom.make((get) => {
      const thread = get(environmentThreadDetails.threadAtom({ environmentId, threadId }));
      const work = thread === null ? null : deriveThreadWork(thread.projection);
      const key = JSON.stringify(work);
      // Streamed text replaces the projection many times a second. The page only follows its work.
      if (previous?.key !== key) previous = { work, key };
      return previous.work;
    }).pipe(Atom.withLabel("mobile:thread-work"));
  }),
);
const NO_WORK = Atom.make<ThreadWork | null>(null);

export function useThreadWork(ref: ScopedThreadRef | null) {
  return useAtomValue(ref === null ? NO_WORK : threadWorkAtom(ref.environmentId)(ref.threadId));
}

const workPickAtom = Atom.family((_key: string) =>
  Atom.make<WorkPick | null>(null).pipe(Atom.keepAlive, Atom.withLabel("mobile:work-pick")),
);
const NO_PICK = Atom.make<WorkPick | null>(null);

export function useWorkPick(key: string | null) {
  return useAtomValue(key === null ? NO_PICK : workPickAtom(key));
}

export function pickWork(key: string, pick: Omit<WorkPick, "request">) {
  const atom = workPickAtom(key);
  const request = (appAtomRegistry.get(atom)?.request ?? 0) + (pick.result === undefined ? 0 : 1);
  appAtomRegistry.set(atom, { ...pick, request });
}

/** Turns the page to a result named in the chat. */
export function pickResult(ref: ScopedThreadRef, key: string, result: WorkResult) {
  const work = appAtomRegistry.get(threadWorkAtom(ref.environmentId)(ref.threadId));
  if (work === null) return;
  pickWork(key, {
    kind: "result",
    arrival: work.arrival,
    result: work.result?.id === result.id ? work.result : result,
  });
}
