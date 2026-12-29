import { useAtomValue } from "@effect/atom-react";
import { enabledEnvironmentIds } from "@t3tools/client-runtime/state/connections";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";
import { useLocale, useMessages } from "gt-react-native";
import { useEffect } from "react";
import { Platform } from "react-native";

import { environmentCatalog } from "../connection/catalog";
import { environmentPresentations } from "../state/presentation";
import { environmentShell } from "../state/shell";
import { coordinatorWidgetSourceAtom } from "./agentActivityCoordinatorState";
import {
  relayAgentActivitySourceAtom,
  setAgentActivityWidgetCoordinatorActive,
} from "./agentActivityRelayState";
import {
  buildLocalAgentActivityAggregate,
  resolveAgentActivityWidgetSource,
  type LocalAgentActivityEnvironmentInput,
} from "./agentActivitySnapshot";
import type { AgentActivityWidgetSource } from "./agentActivityWidgetTimeline";
import { publishAgentActivityWidget } from "./publishAgentActivityWidget";

const agentActivityWidgetSourceAtom = Atom.make<AgentActivityWidgetSource | null>((get) => {
  const catalog = get(environmentCatalog.catalogValueAtom);
  if (!catalog.isReady) return null;

  const enabledIds = [...enabledEnvironmentIds(catalog)];
  const presentations = get(environmentPresentations.presentationsAtom);
  const liveEnvironments: LocalAgentActivityEnvironmentInput[] = [];
  const liveEnvironmentIds = new Set<EnvironmentId>();
  let isConnecting = false;

  for (const environmentId of enabledIds) {
    const presentation = presentations.get(environmentId);
    const phase = presentation?.connection.phase;
    const shell = get(environmentShell.stateValueAtom(environmentId));

    if (phase === "connected" && shell.status === "live" && Option.isSome(shell.snapshot)) {
      liveEnvironmentIds.add(environmentId);
      liveEnvironments.push({
        environmentId,
        projects: shell.snapshot.value.projects,
        threads: shell.snapshot.value.threads,
      });
    } else if (
      phase === "connecting" ||
      phase === "reconnecting" ||
      (phase === "connected" && shell.status === "synchronizing")
    ) {
      isConnecting = true;
    }
  }

  const nowMs = Date.now();
  const localAggregate =
    liveEnvironments.length > 0 ? buildLocalAgentActivityAggregate(liveEnvironments, nowMs) : null;
  const relaySource = get(relayAgentActivitySourceAtom);
  const coordinatorSource = get(coordinatorWidgetSourceAtom);

  return resolveAgentActivityWidgetSource({
    hasEnabledEnvironments: enabledIds.length > 0,
    hasLiveLocalEnvironments: liveEnvironments.length > 0,
    isConnecting,
    localAggregate,
    localEnvironmentIds: liveEnvironmentIds,
    relaySource: relaySource ?? coordinatorSource,
  });
}).pipe(Atom.withEquality((a, b) => JSON.stringify(a) === JSON.stringify(b)));

export function AgentActivityWidgetCoordinator() {
  const source = useAtomValue(agentActivityWidgetSourceAtom);
  const resolve = useMessages();
  const locale = useLocale();

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers this coordinator as the single publisher for the iOS agent activity widget
  useEffect(() => {
    if (Platform.OS !== "ios") return;
    setAgentActivityWidgetCoordinatorActive(true);
    return () => {
      setAgentActivityWidgetCoordinatorActive(false);
    };
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes agent activity from connected environments (and T3 Connect when signed in) to the native iOS widget
  useEffect(() => {
    if (Platform.OS !== "ios" || source === null) return;
    void publishAgentActivityWidget(source, resolve).catch((error: unknown) => {
      console.warn("Could not update agent activity widget", error);
    });
  }, [
    source,
    resolve,
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- widget copy follows the UI language.
    locale,
  ]);

  return null;
}
