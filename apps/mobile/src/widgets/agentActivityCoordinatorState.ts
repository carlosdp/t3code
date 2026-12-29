import type { CoordinatorWidgetSnapshot } from "@t3tools/contracts/environmentHttp";
import { aggregateAgentAwarenessStates } from "@t3tools/shared/agentAwareness";
import * as Atom from "effect/reactivity/Atom";

import { appAtomRegistry } from "../state/atom-registry";
import type { AgentActivityWidgetSource } from "./agentActivityWidgetTimeline";

export const coordinatorWidgetSnapshotAtom = Atom.make<CoordinatorWidgetSnapshot | null>(null).pipe(
  Atom.withLabel("mobile-widget:coordinator-snapshot"),
);

export const coordinatorWidgetSourceAtom = Atom.make<AgentActivityWidgetSource | null>((get) => {
  const snapshot = get(coordinatorWidgetSnapshotAtom);
  if (snapshot === null) return null;
  return {
    kind: "snapshot",
    aggregate: aggregateAgentAwarenessStates(snapshot.activities, Date.now()),
  };
}).pipe(Atom.withLabel("mobile-widget:coordinator-agent-activity"));

export function setCoordinatorWidgetSnapshot(snapshot: CoordinatorWidgetSnapshot | null): void {
  if (typeof appAtomRegistry.set === "function") {
    appAtomRegistry.set(coordinatorWidgetSnapshotAtom, snapshot);
  }
}
