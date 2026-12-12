import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  EnvironmentId,
  ThreadId,
  type CommandProjectView,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import type { HtmlRenderReference } from "@t3tools/shared/htmlRender";
import { useNavigate } from "@tanstack/react-router";
import { Plural, T, useGT, useMessages, Var } from "gt-react";
import {
  ArrowUpRightIcon,
  FileTextIcon,
  LayersIcon,
  MessageSquareTextIcon,
  MonitorIcon,
  Trash2Icon,
} from "lucide-react";

import { cn } from "../../lib/utils";
import { buildThreadRouteParams } from "../../threadRoutes";
import { formatRelativeTimeLabel } from "../../timestampFormat";
import { HtmlRenderFrame } from "../chat/HtmlRenderFrame";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { COMMAND_HEALTH_META, COMMAND_METRIC_TONE_CLASS, phaseDotClassName } from "./commandHealth";

export function CommandProjectCanvas(props: {
  readonly environmentId: EnvironmentId;
  readonly commandThreadRef: ScopedThreadRef | undefined;
  readonly project: CommandProjectView;
  readonly connectedEnvironmentIds: ReadonlySet<string>;
  readonly canOperate: boolean;
  readonly onOpenCommandThread: () => void;
  readonly onDeleteProject: (projectViewId: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const { project } = props;
  const healthMeta = COMMAND_HEALTH_META[project.health];
  const updatedLabel = formatRelativeTimeLabel(project.updatedAt, undefined, m);

  const htmlRender: HtmlRenderReference | null =
    project.htmlAttachmentId === null
      ? null
      : {
          attachmentId: project.htmlAttachmentId,
          title: project.title,
          height: project.htmlHeight ?? 760,
          ...(project.htmlHeights ? { heights: project.htmlHeights } : {}),
        };

  const openThread = (envId: string, threadId: string) => {
    if (!props.connectedEnvironmentIds.has(envId)) return;
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(
        scopeThreadRef(EnvironmentId.make(envId), ThreadId.make(threadId)),
      ),
    });
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto scrollbar-gutter-both">
      <div className="mx-auto flex w-full max-w-[1160px] flex-col gap-5 px-5 py-5 sm:px-7">
        <header className="flex flex-col gap-3 rounded-xl border border-border/70 bg-card/70 p-4 sm:p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant={healthMeta.badgeVariant} size="default">
                  <span
                    className={cn("size-1.5 rounded-full", healthMeta.dotClassName)}
                    aria-hidden
                  />
                  {m(healthMeta.label)}
                </Badge>
                {project.statusLabel ? (
                  <span className="text-xs text-muted-foreground">{project.statusLabel}</span>
                ) : null}
                {updatedLabel ? (
                  <span className="text-xs text-muted-foreground/75">
                    {"· "}
                    <T>
                      Updated <Var>{updatedLabel}</Var>
                    </T>
                  </span>
                ) : null}
              </div>

              <h2 className="text-xl font-semibold tracking-tight text-foreground sm:text-2xl">
                {project.title}
              </h2>
              {project.tagline ? (
                <p className="text-sm text-muted-foreground">{project.tagline}</p>
              ) : null}
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              <Button size="sm" variant="outline" onClick={props.onOpenCommandThread}>
                <MessageSquareTextIcon className="size-3.5" />
                <span>
                  <T>Ask Command</T>
                </span>
              </Button>
              {props.canOperate ? (
                <SharedTooltipTrigger
                  render={
                    <Button
                      aria-label={gt`Dismiss project view`}
                      size="icon-sm"
                      variant="ghost-muted"
                      onClick={() => props.onDeleteProject(project.id)}
                    >
                      <Trash2Icon className="size-3.5" />
                    </Button>
                  }
                  label={<T>Dismiss project view</T>}
                  side="bottom"
                />
              ) : null}
            </div>
          </div>

          {project.machineLabels.length > 0 || project.threads.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5 border-t border-border/50 pt-3">
              {project.machineLabels.map((machine) => (
                <Badge key={machine} variant="outline" size="default">
                  <MonitorIcon className="size-3" />
                  {machine}
                </Badge>
              ))}
              {project.artifactCount > 0 ? (
                <Badge variant="secondary" size="default">
                  <LayersIcon className="size-3" />
                  <T>
                    <Plural
                      n={project.artifactCount}
                      one={
                        <>
                          <Var>{project.artifactCount}</Var> artifact
                        </>
                      }
                    >
                      <Var>{project.artifactCount}</Var> artifacts
                    </Plural>
                  </T>
                </Badge>
              ) : null}
              {project.threads.map((thread) => {
                const reachable = props.connectedEnvironmentIds.has(thread.environmentId);
                const tooltipText = thread.summary
                  ? `${thread.threadTitle} (${thread.environmentLabel}): ${thread.summary}`
                  : `${thread.threadTitle} (${thread.environmentLabel})`;
                return (
                  <SharedTooltipTrigger
                    key={`${thread.environmentId}:${thread.threadId}`}
                    render={
                      <button
                        type="button"
                        disabled={!reachable}
                        onClick={() => openThread(thread.environmentId, thread.threadId)}
                        className={cn(
                          "inline-flex max-w-[260px] items-center gap-1.5 rounded-md border border-border/60 bg-background/70 px-2 py-0.5 text-xs text-foreground transition-colors",
                          reachable
                            ? "cursor-pointer hover:border-border hover:bg-accent/60"
                            : "cursor-default opacity-80",
                        )}
                      >
                        <span
                          className={cn(
                            "size-1.5 shrink-0 rounded-full",
                            phaseDotClassName(thread.phase),
                          )}
                          aria-hidden
                        />
                        <span className="truncate">{thread.threadTitle}</span>
                        {reachable ? (
                          <ArrowUpRightIcon className="size-3 shrink-0 text-muted-foreground" />
                        ) : null}
                      </button>
                    }
                    label={tooltipText}
                    side="bottom"
                  />
                );
              })}
            </div>
          ) : null}
        </header>

        {htmlRender !== null ? (
          <div className="overflow-hidden rounded-xl border border-border/70 bg-card/40">
            <HtmlRenderFrame
              key={htmlRender.attachmentId}
              environmentId={props.environmentId}
              htmlRender={htmlRender}
              threadRef={props.commandThreadRef}
            />
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            {project.summary ? (
              <section className="rounded-xl border border-border/70 bg-card p-5">
                <div className="mb-2 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                  <FileTextIcon className="size-3.5" />
                  <span>
                    <T>Status briefing</T>
                  </span>
                </div>
                <p className="text-sm leading-relaxed text-foreground">{project.summary}</p>
              </section>
            ) : null}

            {project.metrics.length > 0 ? (
              <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {project.metrics.map((metric) => (
                  <div
                    key={`${metric.label}:${metric.value}`}
                    className="rounded-xl border border-border/70 bg-card p-4"
                  >
                    <p className="text-xs text-muted-foreground">{metric.label}</p>
                    <p className="mt-1 text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                      {metric.value}
                    </p>
                    {metric.delta ? (
                      <p
                        className={cn(
                          "mt-1 text-xs font-medium",
                          COMMAND_METRIC_TONE_CLASS[metric.tone ?? "neutral"],
                        )}
                      >
                        {metric.delta}
                      </p>
                    ) : null}
                  </div>
                ))}
              </section>
            ) : null}

            {project.threads.length > 0 ? (
              <section className="rounded-xl border border-border/70 bg-card p-5">
                <h3 className="mb-3 text-xs font-medium uppercase tracking-wider text-muted-foreground">
                  <T>Active threads</T>
                </h3>
                <div className="divide-y divide-border/60">
                  {project.threads.map((thread) => {
                    const reachable = props.connectedEnvironmentIds.has(thread.environmentId);
                    return (
                      <div
                        key={`${thread.environmentId}:${thread.threadId}`}
                        className="flex items-start justify-between gap-3 py-2.5 first:pt-0 last:pb-0"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span
                              className={cn(
                                "size-2 shrink-0 rounded-full",
                                phaseDotClassName(thread.phase),
                              )}
                              aria-hidden
                            />
                            <span className="truncate text-sm font-medium text-foreground">
                              {thread.threadTitle}
                            </span>
                            <Badge variant="outline" size="sm">
                              {thread.environmentLabel}
                            </Badge>
                          </div>
                          {thread.summary ? (
                            <p className="mt-1 pl-4 text-xs text-muted-foreground">
                              {thread.summary}
                            </p>
                          ) : null}
                        </div>
                        {reachable ? (
                          <Button
                            size="xs"
                            variant="ghost"
                            onClick={() => openThread(thread.environmentId, thread.threadId)}
                          >
                            <span>
                              <T>Open</T>
                            </span>
                            <ArrowUpRightIcon className="size-3" />
                          </Button>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </section>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}
