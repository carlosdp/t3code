import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { type EnvironmentId, type ThreadId } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { ExternalLinkIcon, MessageSquareTextIcon, RotateCcwIcon, XIcon } from "lucide-react";

import { ComposerHandleContext } from "../../composerHandleContext";
import type { SideChatParentPanel } from "../../lib/sideChatPane";
import { useQuietThreadShell } from "../../state/entities";
import { useEnvironmentShellHasSnapshot } from "../../state/shell";
import { buildThreadRouteParams } from "../../threadRoutes";
import ChatView from "../ChatView";
import { BackgroundThreadContext } from "../chat/backgroundThread";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

export function CommandThreadPane(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId | null;
  readonly canOperate: boolean;
  readonly startingThread: boolean;
  readonly onEnsureThread: () => void;
  readonly onResetThread: () => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const threadRef =
    props.threadId === null ? null : scopeThreadRef(props.environmentId, props.threadId);
  const shell = useQuietThreadShell(threadRef);
  const snapshotLoaded = useEnvironmentShellHasSnapshot(props.environmentId);

  const openFullThread = () => {
    if (threadRef === null) return;
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(threadRef),
    });
  };

  const panel: SideChatParentPanel | null =
    threadRef === null
      ? null
      : {
          hostRef: threadRef,
          openToolDiff: openFullThread,
          runShellCommand: openFullThread,
        };

  return (
    <aside className="flex h-full w-full flex-col border-l border-border/70 bg-background sm:w-[430px] lg:w-[460px] shrink-0">
      <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-border/70 px-3">
        <div className="flex min-w-0 items-center gap-2">
          <MessageSquareTextIcon className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="truncate text-xs font-semibold text-foreground">
            <T>Command Thread</T>
          </span>
        </div>
        <div className="flex items-center gap-1">
          {threadRef !== null ? (
            <SharedTooltipTrigger
              render={
                <Button
                  aria-label={gt`Open Command thread full screen`}
                  size="icon-xs"
                  variant="ghost-muted"
                  onClick={openFullThread}
                >
                  <ExternalLinkIcon className="size-3.5" />
                </Button>
              }
              label={<T>Open full thread</T>}
              side="bottom"
            />
          ) : null}
          {threadRef !== null && props.canOperate ? (
            <SharedTooltipTrigger
              render={
                <Button
                  aria-label={gt`Reset Command thread`}
                  size="icon-xs"
                  variant="ghost-muted"
                  onClick={props.onResetThread}
                >
                  <RotateCcwIcon className="size-3.5" />
                </Button>
              }
              label={<T>Reset thread</T>}
              side="bottom"
            />
          ) : null}
          <Button
            aria-label={gt`Close Command thread`}
            size="icon-xs"
            variant="ghost-muted"
            onClick={props.onClose}
          >
            <XIcon className="size-3.5" />
          </Button>
        </div>
      </div>

      {threadRef === null ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
          <MessageSquareTextIcon className="size-8 text-muted-foreground/50" />
          <div className="space-y-1">
            <p className="text-sm font-medium text-foreground">
              <T>No Command thread yet</T>
            </p>
            <p className="max-w-xs text-xs text-muted-foreground">
              <T>
                Start the persistent Command thread to monitor active work across your machines or
                steer how project views are organized.
              </T>
            </p>
          </div>
          {props.canOperate ? (
            <Button size="sm" disabled={props.startingThread} onClick={props.onEnsureThread}>
              <T>Start Command thread</T>
            </Button>
          ) : null}
        </div>
      ) : shell === null ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
          <p className="text-xs text-muted-foreground" role="status">
            {snapshotLoaded
              ? gt`Command thread is no longer available.`
              : gt`Loading Command thread…`}
          </p>
          {snapshotLoaded && props.canOperate ? (
            <Button size="xs" variant="outline" onClick={props.onResetThread}>
              <T>Recreate Command thread</T>
            </Button>
          ) : null}
        </div>
      ) : (
        <div data-side-chat-pane className="flex min-h-0 flex-1 flex-col">
          <BackgroundThreadContext value>
            <ComposerHandleContext value={null}>
              <ChatView
                environmentId={threadRef.environmentId}
                threadId={threadRef.threadId}
                routeKind="server"
                {...(panel ? { embedded: panel } : {})}
              />
            </ComposerHandleContext>
          </BackgroundThreadContext>
        </div>
      )}
    </aside>
  );
}
