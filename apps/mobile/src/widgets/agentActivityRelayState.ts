import * as Atom from "effect/reactivity/Atom";

import { appAtomRegistry } from "../state/atom-registry";
import type { AgentActivityWidgetSource } from "./agentActivityWidgetTimeline";

export const relayAgentActivitySourceAtom = Atom.make<AgentActivityWidgetSource | null>(null).pipe(
  Atom.withLabel("mobile-widget:relay-agent-activity"),
);

let coordinatorActive = false;

export function isAgentActivityWidgetCoordinatorActive(): boolean {
  return coordinatorActive;
}

export function setAgentActivityWidgetCoordinatorActive(active: boolean): void {
  coordinatorActive = active;
}

export function setRelayAgentActivitySource(source: AgentActivityWidgetSource | null): void {
  if (typeof appAtomRegistry.set === "function") {
    appAtomRegistry.set(relayAgentActivitySourceAtom, source);
  }
}
