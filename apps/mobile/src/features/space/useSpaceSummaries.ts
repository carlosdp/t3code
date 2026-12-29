import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { CoordinatorSpaceSummaryRequest } from "@t3tools/contracts/environmentHttp";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Semaphore from "effect/Semaphore";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useLocale } from "gt-react-native";
import { useEffect, useRef, useState } from "react";

import { runtime } from "../../lib/runtime";
import { appAtomRegistry } from "../../state/atom-registry";
import { mobilePreferencesAtom } from "../../state/preferences";
import { threadRowPermissionsAtom } from "../../state/thread-row-permissions-atom";
import { fetchCoordinatorSpaceTextCommand } from "../agent-awareness/coordinatorClient";
import type { SpaceGroup, SpaceMember } from "./space-threads";

const slots = Semaphore.makeUnsafe(2);

const summarize = Effect.fn("Space.summarize")(function* (
  coordinatorEnvironmentId: EnvironmentId,
  request: CoordinatorSpaceSummaryRequest,
) {
  const { environmentId, agent } = request;
  let excerpt: string | undefined;
  if (environmentId !== coordinatorEnvironmentId) {
    const response = yield* fetchCoordinatorSpaceTextCommand.run(appAtomRegistry, {
      environmentId,
      input: { operation: "spaceExcerpt", payload: { agent, coordinatorEnvironmentId } },
    });
    if (!response?.text) return null;
    excerpt = response.text;
  }
  const response = yield* fetchCoordinatorSpaceTextCommand.run(appAtomRegistry, {
    environmentId: coordinatorEnvironmentId,
    input: {
      operation: "spaceSummary",
      payload: excerpt ? { ...request, excerpt } : request,
    },
  });
  return response?.text ?? null;
}, slots.withPermits(1));

function observe(
  coordinator: EnvironmentId,
  request: CoordinatorSpaceSummaryRequest,
  publish: (text: string) => void,
) {
  const controller = new AbortController();
  const { signal } = controller;
  let retryMs = 15_000;
  let timer = setTimeout(refresh, 360);
  function refresh() {
    void runtime.runPromiseExit(summarize(coordinator, request), { signal }).then((exit) => {
      if (signal.aborted) return;
      const text = Exit.isSuccess(exit) ? exit.value : null;
      if (text) publish(text);
      if (!text || request.agent.state === "working") {
        timer = setTimeout(refresh, text ? 30_000 : retryMs);
        retryMs = text ? 15_000 : Math.min(120_000, retryMs * 2);
      }
    });
  }
  return () => {
    clearTimeout(timer);
    controller.abort();
  };
}

export function useSpaceSummaries(
  groups: readonly SpaceGroup[],
  visible: readonly string[],
  focus: string | null,
  active: boolean,
) {
  const prefs = useAtomValue(mobilePreferencesAtom);
  const locale = useLocale();
  const settings = AsyncResult.isSuccess(prefs) ? prefs.value : null;
  const coordinator = settings?.coordinatorEnvironmentId;
  const mode = settings?.spaceSummaries ?? "all";
  const permissions = useAtomValue(threadRowPermissionsAtom);
  const [cache, setCache] = useState<ReadonlyMap<string, string>>(() => new Map());
  const observers = useRef(new Map<string, () => void>());
  const targets = new Map<string, { key: string; request: CoordinatorSpaceSummaryRequest }>();
  const candidates = new Set(focus ? [focus] : visible);
  function include({ thread, key, state }: SpaceMember, compact: boolean) {
    if (!candidates.delete(key) || !permissions.get(thread.environmentId)?.canOperateThread) return;
    const run = thread.latestRun;
    if (!run || (mode === "requests" && state !== "attention")) return;
    const phase = focus && state === "idle" && run.status === "completed" ? "done" : state;
    if (phase === "idle") return;
    const request = {
      environmentId: thread.environmentId,
      agent: { threadId: thread.id, runId: run.runId, state: phase },
      locale,
      compact,
      useModelReasoning: settings?.spaceSummaryModelReasoning === true,
    };
    const token = JSON.stringify([
      coordinator,
      request,
      run.assistantMessageId,
      thread.source.pendingRuntimeRequest?.id,
      thread.pendingUserInputAt,
    ]);
    targets.set(token, { key, request });
  }
  if (active && mode !== "off" && coordinator && permissions.get(coordinator)?.canOperateThread) {
    for (const group of groups) {
      if (!candidates.size) break;
      include(group.lead, false);
      for (const member of group.members) include(member, !focus && group.members.length > 1);
    }
  }
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Preserve in-flight requests across pans and cancel only speakers that left the scene or changed turns.
  useEffect(() => {
    for (const [token, cancel] of observers.current) {
      if (!targets.has(token)) {
        cancel();
        observers.current.delete(token);
      }
    }
    if (!coordinator) return;
    for (const [token, target] of targets) {
      const { request } = target;
      if (observers.current.has(token)) continue;
      observers.current.set(
        token,
        observe(coordinator, request, (text) => {
          setCache((previous) => {
            if (previous.get(token) === text) return previous;
            const next = new Map(previous);
            next.delete(token);
            next.set(token, text);
            if (next.size > 48) next.delete(next.keys().next().value!);
            return next;
          });
        }),
      );
    }
  }, [targets, coordinator]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Stop the coordinator subscriptions on tab unmount.
  useEffect(() => {
    const current = observers.current;
    return () => {
      for (const cancel of current.values()) cancel();
      current.clear();
    };
  }, []);
  const captions = new Map<string, string>();
  for (const [token, target] of targets) {
    const { key } = target;
    const text = cache.get(token);
    if (text) captions.set(key, text);
  }
  return captions;
}
