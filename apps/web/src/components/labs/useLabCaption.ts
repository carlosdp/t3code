import { useAtomValue } from "@effect/atom-react";
import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { CoordinatorSpaceSummaryRequest } from "@t3tools/contracts/environmentHttp";
import { useLocale } from "gt-react";
import { useEffect, useEffectEvent, useState } from "react";

import {
  fetchCoordinatorSpaceTextCommand,
  fetchCoordinatorStateCommand,
} from "~/state/coordinator";
import { readEnvironmentScope, useEnvironmentScope } from "~/state/session";
import { environmentThreadShells } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";

const quiet = { reportFailure: false, reportDefect: false };
type Phase = CoordinatorSpaceSummaryRequest["agent"]["state"];

export function useLabCaption(thread: ScopedThreadRef, phase: Phase | null) {
  const { environmentId, threadId } = thread;
  const locale = useLocale();
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const shell = environmentThreadShells.quietThreadShellAtom(thread);
  const runId = useAtomValue(shell, (value) => value?.latestRun?.runId);
  const requestId = useAtomValue(shell, (value) => value?.source.pendingRuntimeRequest?.id);
  const fetchState = useAtomCommand(fetchCoordinatorStateCommand, quiet);
  const fetchText = useAtomCommand(fetchCoordinatorSpaceTextCommand, quiet);
  const [caption, setCaption] = useState<{ key: string; text: string | null } | null>(null);

  const key =
    canRead && canOperate && runId && phase
      ? JSON.stringify([environmentId, threadId, runId, phase, requestId, locale])
      : null;

  const summarize = useEffectEvent(async (signal: AbortSignal) => {
    if (!phase || !runId || !key) return;
    const agent = { threadId, runId, state: phase };
    const probe = await fetchState({ environmentId, input: undefined }, { signal });
    if (signal.aborted || probe._tag !== "Success" || probe.value.kind !== "ok") return;
    const { role, upstream } = probe.value.state;
    if (role === "standalone") {
      setCaption({ key, text: null });
      return;
    }
    let coordinatorEnvironmentId = environmentId;
    let excerpt: string | undefined;
    if (role !== "coordinator") {
      if (role !== "member" || upstream?.status !== "connected") return;
      coordinatorEnvironmentId = upstream.coordinatorEnvironmentId;
      if (
        !readEnvironmentScope(coordinatorEnvironmentId, AuthOrchestrationReadScope) ||
        !readEnvironmentScope(coordinatorEnvironmentId, AuthOrchestrationOperateScope)
      )
        return;
      const response = await fetchText(
        {
          environmentId,
          input: { operation: "spaceExcerpt", payload: { agent, coordinatorEnvironmentId } },
        },
        { signal },
      );
      if (signal.aborted || response._tag !== "Success" || !response.value?.text) return;
      excerpt = response.value.text;
    }
    const result = await fetchText(
      {
        environmentId: coordinatorEnvironmentId,
        input: {
          operation: "spaceSummary",
          payload: {
            environmentId,
            agent,
            locale,
            useModelReasoning: false,
            ...(excerpt ? { excerpt } : {}),
          },
        },
      },
      { signal },
    );
    if (!signal.aborted && result._tag === "Success" && result.value?.text) {
      setCaption({ key, text: result.value.text });
    }
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Only request a coordinator caption after the walk, cancelling when this run leaves the foreground.
  useEffect(() => {
    if (!key) return;
    let current: AbortController | undefined;
    let timer: number | undefined;
    function update() {
      current?.abort();
      window.clearTimeout(timer);
      if (document.hidden) return;
      const controller = new AbortController();
      current = controller;
      const refresh = async () => {
        await summarize(controller.signal);
        if (!controller.signal.aborted && phase === "working") {
          timer = window.setTimeout(refresh, 30_000);
        }
      };
      timer = window.setTimeout(refresh, 900);
    }
    update();
    document.addEventListener("visibilitychange", update);
    return () => {
      current?.abort();
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, [key, phase]);

  // Keep the localized status visible while waiting. Only standalone environments
  // need the raw, potentially untranslated message in place of a coordinator caption.
  return {
    summary: caption?.key === key ? caption.text : null,
    showExcerpt: !key || (caption?.key === key && caption.text === null),
  };
}
