import type { CommandProjectView } from "@t3tools/contracts";
import { Plural, T, useMessages, Var } from "gt-react";
import { ArrowRightIcon, LayersIcon, MonitorIcon } from "lucide-react";

import { cn } from "../../lib/utils";
import { formatRelativeTimeLabel } from "../../timestampFormat";
import { Badge } from "../ui/badge";
import { COMMAND_HEALTH_META, COMMAND_METRIC_TONE_CLASS } from "./commandHealth";

export function CommandOverviewGrid(props: {
  readonly projects: ReadonlyArray<CommandProjectView>;
  readonly onSelectProject: (projectId: string) => void;
}) {
  const m = useMessages();

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto scrollbar-gutter-both">
      <div className="mx-auto flex w-full max-w-[1160px] flex-col gap-5 px-5 py-6 sm:px-7">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-foreground">
            <T>Active Projects</T>
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            <T>
              Automatically delimited from running threads across your machines. Select any project
              for its full visual briefing.
            </T>
          </p>
        </div>

        <div className="grid grid-cols-[repeat(auto-fill,minmax(340px,1fr))] gap-4">
          {props.projects.map((project) => {
            const healthMeta = COMMAND_HEALTH_META[project.health];
            const updatedLabel = formatRelativeTimeLabel(project.updatedAt, undefined, m);
            return (
              <button
                key={project.id}
                type="button"
                onClick={() => props.onSelectProject(project.id)}
                className="group flex flex-col justify-between gap-4 rounded-xl border border-border/70 bg-card/80 p-5 text-left transition-colors hover:border-border hover:bg-card"
              >
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Badge variant={healthMeta.badgeVariant} size="default">
                        <span
                          className={cn("size-1.5 rounded-full", healthMeta.dotClassName)}
                          aria-hidden
                        />
                        {m(healthMeta.label)}
                      </Badge>
                      {updatedLabel ? (
                        <span className="text-xs text-muted-foreground">{updatedLabel}</span>
                      ) : null}
                    </div>
                    <ArrowRightIcon className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-foreground" />
                  </div>

                  <div>
                    <h3 className="text-base font-semibold tracking-tight text-foreground">
                      {project.title}
                    </h3>
                    {project.tagline ? (
                      <p className="mt-1 text-sm text-muted-foreground">{project.tagline}</p>
                    ) : null}
                  </div>

                  {project.summary ? (
                    <p className="line-clamp-3 text-xs leading-relaxed text-muted-foreground">
                      {project.summary}
                    </p>
                  ) : null}
                </div>

                <div className="space-y-3">
                  {project.metrics.length > 0 ? (
                    <div className="grid grid-cols-3 gap-2">
                      {project.metrics.slice(0, 3).map((metric) => (
                        <div
                          key={`${metric.label}:${metric.value}`}
                          className="rounded-lg border border-border/50 bg-background/60 px-2.5 py-2"
                        >
                          <p className="truncate text-2xs text-muted-foreground">{metric.label}</p>
                          <p className="mt-0.5 truncate text-sm font-semibold tabular-nums text-foreground">
                            {metric.value}
                          </p>
                          {metric.delta ? (
                            <p
                              className={cn(
                                "truncate text-3xs",
                                COMMAND_METRIC_TONE_CLASS[metric.tone ?? "neutral"],
                              )}
                            >
                              {metric.delta}
                            </p>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  ) : null}

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/50 pt-3 text-xs text-muted-foreground">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {project.machineLabels.map((machine) => (
                        <span
                          key={machine}
                          className="inline-flex items-center gap-1 rounded bg-muted/60 px-1.5 py-0.5 text-2xs"
                        >
                          <MonitorIcon className="size-3" />
                          {machine}
                        </span>
                      ))}
                    </div>
                    <div className="flex items-center gap-2.5">
                      <span>
                        <T>
                          <Plural
                            n={project.threads.length}
                            one={
                              <>
                                <Var>{project.threads.length}</Var> thread
                              </>
                            }
                          >
                            <Var>{project.threads.length}</Var> threads
                          </Plural>
                        </T>
                      </span>
                      {project.artifactCount > 0 ? (
                        <span className="inline-flex items-center gap-1">
                          <LayersIcon className="size-3" />
                          <Var>{project.artifactCount}</Var>
                        </span>
                      ) : null}
                    </div>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
