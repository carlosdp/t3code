import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  DEFAULT_SERVER_SETTINGS,
  IsoDateTime,
  isListedThreadLineage,
  PRIMARY_LOCAL_ENVIRONMENT_ID,
  type CommandObservedThread,
  type EnvironmentId,
  type ModelSelection,
} from "@t3tools/contracts";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { Plural, T, useGT, useMessages, Var } from "gt-react";
import {
  AlertCircleIcon,
  BotIcon,
  LayoutGridIcon,
  MessageSquareTextIcon,
  MonitorIcon,
  RadarIcon,
  SettingsIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { cn } from "../../lib/utils";
import { workspaceAreaProps } from "../../lib/workspaceFocus";
import { useProjects, useQuietThreadShells } from "../../state/entities";
import { useEnvironments } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { formatRelativeTimeLabel } from "../../timestampFormat";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { RefreshIcon } from "../ui/refresh-icon";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Spinner } from "../ui/spinner";
import { toastManager } from "../ui/toast";
import { COMMAND_HEALTH_META } from "./commandHealth";
import { CommandOverviewGrid } from "./CommandOverviewGrid";
import { CommandProjectCanvas } from "./CommandProjectCanvas";
import { CommandSetupCard } from "./CommandSetupCard";
import { CommandThreadPane } from "./CommandThreadPane";

export interface CommandRouteSearch {
  readonly env?: string | undefined;
  readonly project?: string | undefined;
  readonly thread?: boolean | undefined;
}

const ALL_PROJECTS_KEY = "__overview__";

function formatModelPill(selection: ModelSelection | null): string | null {
  if (!selection) return null;
  const reasoning = selection.options?.find(
    (opt) =>
      opt.id === "reasoningEffort" ||
      opt.id === "effort" ||
      opt.id === "reasoning" ||
      opt.id === "variant" ||
      opt.id === "thinking_level" ||
      opt.id === "thought_level",
  );
  const effortLabel =
    reasoning && typeof reasoning.value === "string" && reasoning.value.length > 0
      ? ` · ${reasoning.value}`
      : "";
  return `${selection.model}${effortLabel}`;
}

export function CommandPage() {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const search = useSearch({ from: "/_chat/command" });
  const { environments } = useEnvironments();
  const allThreadShells = useQuietThreadShells(true);
  const allProjects = useProjects();

  const connectedEnvironments = environments.filter(
    (env) => env.connection.phase === "connected" && env.serverConfig !== null,
  );
  const connectedIds = new Set<string>(connectedEnvironments.map((env) => env.environmentId));

  const preferredEnv =
    (search.env
      ? connectedEnvironments.find((env) => env.environmentId === search.env)
      : undefined) ??
    connectedEnvironments.find((env) => env.environmentId === PRIMARY_LOCAL_ENVIRONMENT_ID) ??
    connectedEnvironments[0] ??
    null;

  const hostEnvironmentId: EnvironmentId | null = preferredEnv?.environmentId ?? null;
  const hostSettings = preferredEnv?.serverConfig?.settings ?? DEFAULT_SERVER_SETTINGS;

  const commandQuery = useEnvironmentQuery(
    hostEnvironmentId !== null
      ? serverEnvironment.commandLive({ environmentId: hostEnvironmentId, input: {} })
      : null,
    m,
  );
  const state = commandQuery.data ?? null;

  const canOperate = useAtomValue(
    serverEnvironment.commandRefreshNow.permissionAtom(hostEnvironmentId),
  );
  const canConfigure = useAtomValue(
    serverEnvironment.updateSettings.permissionAtom(hostEnvironmentId),
  );

  const runRefreshNow = useAtomCommand(serverEnvironment.commandRefreshNow, {
    label: "command refresh",
  });
  const runEnsureThread = useAtomCommand(serverEnvironment.commandEnsureThread, {
    label: "command ensure thread",
  });
  const runResetThread = useAtomCommand(serverEnvironment.commandResetThread, {
    label: "command reset thread",
  });
  const runDeleteProject = useAtomCommand(serverEnvironment.commandDeleteProject, {
    label: "command delete project",
  });
  const runSyncObserved = useAtomCommand(serverEnvironment.commandSyncObservedThreads, {
    label: "command sync observed threads",
    reportFailure: false,
  });
  const runUpdateSettings = useAtomCommand(serverEnvironment.updateSettings, {
    label: "command settings save",
  });

  const [threadPaneOpen, setThreadPaneOpen] = useState(search.thread === true);
  const [selectedKey, setSelectedKey] = useState<string | null>(search.project ?? null);
  const [savingSetup, setSavingSetup] = useState(false);
  const [startingThread, setStartingThread] = useState(false);

  const lastSyncedSignatureRef = useRef<string>("");

  const collectObservedRemoteThreads = (): ReadonlyArray<CommandObservedThread> => {
    if (hostEnvironmentId === null || connectedEnvironments.length <= 1) return [];
    const projectTitleMap = new Map<string, string>(
      allProjects.map((project) => [`${project.environmentId}:${project.id}`, project.title]),
    );
    const envLabelMap = new Map<string, string>(
      connectedEnvironments.map((env) => [
        env.environmentId,
        env.serverConfig?.environment.label ?? env.label,
      ]),
    );
    const nowMs = Date.now();
    const observed: CommandObservedThread[] = [];
    for (const thread of allThreadShells) {
      if (thread.environmentId === hostEnvironmentId) continue;
      if (thread.archivedAt !== null) continue;
      if (!isListedThreadLineage(thread.lineage)) continue;
      if (thread.settledOverride === "settled") continue;
      if (thread.settledAt !== null && thread.settledOverride !== "active") continue;
      if (thread.snoozedUntil !== null && Date.parse(thread.snoozedUntil) > nowMs) continue;
      const phase = thread.hasPendingApprovals
        ? "waiting_for_approval"
        : thread.hasPendingUserInput
          ? "waiting_for_input"
          : thread.latestRun?.status === "running" ||
              thread.latestRun?.status === "starting" ||
              thread.latestRun?.status === "preparing"
            ? "running"
            : thread.latestRun?.status === "failed"
              ? "failed"
              : "active";
      observed.push({
        environmentId: thread.environmentId,
        environmentLabel: envLabelMap.get(thread.environmentId) ?? thread.environmentId,
        threadId: thread.id,
        threadTitle: thread.title,
        projectTitle: projectTitleMap.get(`${thread.environmentId}:${thread.projectId}`),
        branch: thread.branch ?? undefined,
        phase,
        modelTitle: thread.modelSelection.model,
        updatedAt: IsoDateTime.make(thread.updatedAt),
      });
    }
    return observed;
  };

  // Push client-observed remote threads to the host server so scheduled Command sweeps see all connected machines.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- syncs connected multi-environment thread list to the host CommandService
  useEffect(() => {
    if (hostEnvironmentId === null || !canOperate) return;
    const observed = collectObservedRemoteThreads();
    if (observed.length === 0) return;
    const signature = observed
      .map((t) => `${t.environmentId}:${t.threadId}:${t.phase}:${t.updatedAt}`)
      .join("|");
    if (signature === lastSyncedSignatureRef.current) return;
    lastSyncedSignatureRef.current = signature;
    void runSyncObserved({
      environmentId: hostEnvironmentId,
      input: { threads: observed },
    });
  });

  const projects = state?.projects ?? [];
  const effectiveSelectedKey =
    selectedKey === ALL_PROJECTS_KEY && projects.length > 1
      ? ALL_PROJECTS_KEY
      : projects.some((p) => p.id === selectedKey)
        ? selectedKey
        : (projects[0]?.id ?? null);

  const selectedProject =
    effectiveSelectedKey !== null && effectiveSelectedKey !== ALL_PROJECTS_KEY
      ? (projects.find((p) => p.id === effectiveSelectedKey) ?? null)
      : null;

  const commandThreadRef =
    hostEnvironmentId !== null && state?.threadId !== null && state?.threadId !== undefined
      ? scopeThreadRef(hostEnvironmentId, state.threadId)
      : undefined;

  const isRefreshing = state?.status === "refreshing";
  const modelPill = formatModelPill(state?.modelSelection ?? hostSettings.commandModelSelection);
  const lastRefreshedLabel = state?.lastRefreshedAt
    ? formatRelativeTimeLabel(state.lastRefreshedAt, undefined, m)
    : "";

  const handleSelectKey = (nextKey: string) => {
    setSelectedKey(nextKey);
    void navigate({
      to: "/command",
      search: {
        ...(search.env ? { env: search.env } : {}),
        ...(nextKey !== ALL_PROJECTS_KEY ? { project: nextKey } : {}),
        ...(threadPaneOpen ? { thread: true } : {}),
      },
      replace: true,
    });
  };

  const handleRefreshNow = async () => {
    if (hostEnvironmentId === null) return;
    const observedRemoteThreads = collectObservedRemoteThreads();
    const result = await runRefreshNow({
      environmentId: hostEnvironmentId,
      input: {
        force: true,
        ...(observedRemoteThreads.length > 0 ? { observedThreads: observedRemoteThreads } : {}),
      },
    });
    if (result._tag === "Success") {
      toastManager.add({
        type: "info",
        title: gt`Command sweep started`,
        description: gt`Monitoring active threads across your machines and updating project views.`,
      });
    }
  };

  const handleEnsureThread = async () => {
    if (hostEnvironmentId === null) return;
    setStartingThread(true);
    await runEnsureThread({ environmentId: hostEnvironmentId, input: {} });
    setStartingThread(false);
  };

  const handleResetThread = async () => {
    if (hostEnvironmentId === null) return;
    const result = await runResetThread({ environmentId: hostEnvironmentId, input: {} });
    if (result._tag === "Success") {
      toastManager.add({
        type: "info",
        title: gt`Command thread reset`,
        description: gt`The next sweep will start a fresh persistent Command thread.`,
      });
    }
  };

  const handleDeleteProject = async (projectViewId: string) => {
    if (hostEnvironmentId === null) return;
    await runDeleteProject({
      environmentId: hostEnvironmentId,
      input: { projectViewId },
    });
  };

  const handleSaveAndRun = async (input: {
    readonly modelSelection: ModelSelection;
    readonly refreshIntervalMinutes: number;
  }) => {
    if (hostEnvironmentId === null) return;
    setSavingSetup(true);
    const saved = await runUpdateSettings({
      environmentId: hostEnvironmentId,
      input: {
        patch: {
          commandEnabled: true,
          commandModelSelection: input.modelSelection,
          commandRefreshIntervalMinutes: input.refreshIntervalMinutes,
        },
      },
    });
    if (saved._tag === "Success") {
      const observedRemoteThreads = collectObservedRemoteThreads();
      await runRefreshNow({
        environmentId: hostEnvironmentId,
        input: {
          force: true,
          ...(observedRemoteThreads.length > 0 ? { observedThreads: observedRemoteThreads } : {}),
        },
      });
      setThreadPaneOpen(true);
    }
    setSavingSetup(false);
  };

  if (hostEnvironmentId === null) {
    return (
      <main
        {...workspaceAreaProps("command", 1, gt`Command`)}
        className="flex min-h-0 flex-1 flex-col items-center justify-center p-6 text-center"
      >
        <RadarIcon className="size-8 text-muted-foreground/50" />
        <p className="mt-3 text-sm font-medium text-foreground">
          <T>Connect an environment to use Command</T>
        </p>
        <p className="mt-1 max-w-sm text-xs text-muted-foreground">
          <T>
            Command monitors running threads across your connected environments and generates live
            visual project briefings.
          </T>
        </p>
      </main>
    );
  }

  const needsSetup =
    state !== null &&
    state.modelSelection === null &&
    projects.length === 0 &&
    state.threadId === null;

  const uniqueProjectThreads = new Set(
    projects.flatMap((p) => p.threads.map((t) => `${t.environmentId}:${t.threadId}`)),
  ).size;
  const uniqueProjectMachines = new Set(projects.flatMap((p) => p.machineLabels)).size;
  const displayedActiveThreadCount = Math.max(state?.activeThreadCount ?? 0, uniqueProjectThreads);
  const displayedMachineCount = Math.max(
    state?.connectedMachineCount ?? 1,
    connectedEnvironments.length,
    uniqueProjectMachines,
  );

  return (
    <main
      {...workspaceAreaProps("command", 1, gt`Command`)}
      className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background"
    >
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border/70 px-4 py-2.5 sm:px-5">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex items-center gap-2">
            <RadarIcon className="size-4 shrink-0 text-foreground" />
            <h1 className="text-sm font-semibold tracking-tight text-foreground">
              <T>Command</T>
            </h1>
          </div>

          <div className="hidden items-center gap-1.5 sm:flex">
            <Badge variant="secondary" size="default">
              <T>
                <Plural
                  n={projects.length}
                  one={
                    <>
                      <Var>{projects.length}</Var> project
                    </>
                  }
                >
                  <Var>{projects.length}</Var> projects
                </Plural>
              </T>
            </Badge>
            <Badge variant="outline" size="default">
              <T>
                <Plural
                  n={displayedActiveThreadCount}
                  one={
                    <>
                      <Var>{displayedActiveThreadCount}</Var> active thread
                    </>
                  }
                >
                  <Var>{displayedActiveThreadCount}</Var> active threads
                </Plural>
              </T>
            </Badge>
            <Badge variant="outline" size="default">
              <MonitorIcon className="size-3" />
              <T>
                <Plural
                  n={displayedMachineCount}
                  one={
                    <>
                      <Var>{displayedMachineCount}</Var> machine
                    </>
                  }
                >
                  <Var>{displayedMachineCount}</Var> machines
                </Plural>
              </T>
            </Badge>
          </div>

          {isRefreshing ? (
            <span className="inline-flex items-center gap-1.5 text-xs text-info-foreground">
              <Spinner size="xs" />
              <T>Sweeping threads…</T>
            </span>
          ) : state?.lastError ? (
            <SharedTooltipTrigger
              render={
                <span className="inline-flex max-w-[260px] items-center gap-1 truncate text-xs text-destructive-foreground">
                  <AlertCircleIcon className="size-3.5 shrink-0" />
                  <span className="truncate">{state.lastError}</span>
                </span>
              }
              label={state.lastError}
              side="bottom"
            />
          ) : lastRefreshedLabel ? (
            <span className="hidden text-xs text-muted-foreground lg:inline">
              <T>
                Updated <Var>{lastRefreshedLabel}</Var>
              </T>
              {state?.enabled && state.modelSelection !== null ? (
                <>
                  {" · "}
                  <T>
                    Auto every <Var>{state.refreshIntervalMinutes}</Var>m
                  </T>
                </>
              ) : null}
            </span>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {modelPill ? (
            <Button
              size="xs"
              variant="ghost-muted"
              onClick={() => void navigate({ to: "/settings/command" })}
            >
              <BotIcon className="size-3" />
              <span className="max-w-[180px] truncate">{modelPill}</span>
            </Button>
          ) : null}

          <Button
            size="sm"
            variant="outline"
            disabled={!canOperate || isRefreshing || state?.modelSelection === null}
            onClick={() => void handleRefreshNow()}
          >
            <RefreshIcon refreshing={isRefreshing} />
            <span>
              <T>Refresh</T>
            </span>
          </Button>

          <Button
            size="sm"
            variant={threadPaneOpen ? "default" : "outline"}
            onClick={() => setThreadPaneOpen((open) => !open)}
          >
            <MessageSquareTextIcon className="size-3.5" />
            <span className="hidden sm:inline">
              <T>Thread</T>
            </span>
          </Button>

          <SharedTooltipTrigger
            render={
              <Button
                aria-label={gt`Command settings`}
                size="icon-sm"
                variant="ghost-muted"
                onClick={() => void navigate({ to: "/settings/command" })}
              >
                <SettingsIcon className="size-3.5" />
              </Button>
            }
            label={<T>Command settings</T>}
            side="bottom"
          />
        </div>
      </header>

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {projects.length > 0 ? (
          <nav
            aria-label={gt`Command projects`}
            className="hidden w-72 shrink-0 flex-col border-r border-border/70 bg-card/30 md:flex"
          >
            <div className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto p-3">
              {projects.length > 1 ? (
                <button
                  type="button"
                  onClick={() => handleSelectKey(ALL_PROJECTS_KEY)}
                  className={cn(
                    "flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium transition-colors",
                    effectiveSelectedKey === ALL_PROJECTS_KEY
                      ? "bg-accent text-accent-foreground"
                      : "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
                  )}
                >
                  <span className="inline-flex items-center gap-2">
                    <LayoutGridIcon className="size-3.5" />
                    <T>All projects</T>
                  </span>
                  <span className="tabular-nums opacity-75">{projects.length}</span>
                </button>
              ) : null}

              <div className="mt-1 px-2 text-2xs font-medium uppercase tracking-wider text-muted-foreground/75">
                <T>Active Views</T>
              </div>

              {projects.map((project) => {
                const active = effectiveSelectedKey === project.id;
                const healthMeta = COMMAND_HEALTH_META[project.health];
                return (
                  <button
                    key={project.id}
                    type="button"
                    onClick={() => handleSelectKey(project.id)}
                    className={cn(
                      "flex flex-col gap-1.5 rounded-xl border p-3 text-left transition-colors",
                      active
                        ? "border-border bg-card shadow-2xs"
                        : "border-transparent hover:border-border/60 hover:bg-card/60",
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex min-w-0 items-center gap-2">
                        <span
                          className={cn("size-2 shrink-0 rounded-full", healthMeta.dotClassName)}
                          aria-hidden
                        />
                        <span className="truncate text-sm font-medium text-foreground">
                          {project.title}
                        </span>
                      </span>
                      <span className="shrink-0 text-2xs tabular-nums text-muted-foreground">
                        {project.threads.length}
                      </span>
                    </div>

                    {project.tagline ? (
                      <p className="line-clamp-2 text-xs leading-snug text-muted-foreground">
                        {project.tagline}
                      </p>
                    ) : null}

                    {project.metrics.length > 0 ? (
                      <div className="mt-0.5 flex flex-wrap gap-1.5">
                        {project.metrics.slice(0, 2).map((metric) => (
                          <span
                            key={`${metric.label}:${metric.value}`}
                            className="inline-flex items-center gap-1 rounded bg-muted/70 px-1.5 py-0.5 text-2xs text-foreground"
                          >
                            <span className="text-muted-foreground">{metric.label}</span>
                            <span className="font-semibold tabular-nums">{metric.value}</span>
                          </span>
                        ))}
                      </div>
                    ) : null}

                    {project.machineLabels.length > 0 ? (
                      <div className="flex flex-wrap items-center gap-1 pt-0.5 text-3xs text-muted-foreground/80">
                        <MonitorIcon className="size-2.5 shrink-0" />
                        <span className="truncate">{project.machineLabels.join(" · ")}</span>
                      </div>
                    ) : null}
                  </button>
                );
              })}
            </div>
          </nav>
        ) : null}

        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          {projects.length > 0 ? (
            <div className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-border/60 px-4 py-2 md:hidden">
              {projects.length > 1 ? (
                <Button
                  size="xs"
                  variant={effectiveSelectedKey === ALL_PROJECTS_KEY ? "default" : "outline"}
                  onClick={() => handleSelectKey(ALL_PROJECTS_KEY)}
                >
                  <LayoutGridIcon className="size-3" />
                  <T>All</T>
                </Button>
              ) : null}
              {projects.map((project) => {
                const healthMeta = COMMAND_HEALTH_META[project.health];
                return (
                  <Button
                    key={project.id}
                    size="xs"
                    variant={effectiveSelectedKey === project.id ? "default" : "outline"}
                    onClick={() => handleSelectKey(project.id)}
                  >
                    <span
                      className={cn("size-1.5 rounded-full", healthMeta.dotClassName)}
                      aria-hidden
                    />
                    <span>{project.title}</span>
                  </Button>
                );
              })}
            </div>
          ) : null}

          {needsSetup ? (
            <CommandSetupCard
              environmentId={hostEnvironmentId}
              settings={hostSettings}
              canConfigure={canConfigure}
              canOperate={canOperate}
              saving={savingSetup}
              onSaveAndRun={(input) => void handleSaveAndRun(input)}
            />
          ) : effectiveSelectedKey === ALL_PROJECTS_KEY && projects.length > 1 ? (
            <CommandOverviewGrid
              projects={projects}
              onSelectProject={(projectId) => handleSelectKey(projectId)}
            />
          ) : selectedProject !== null ? (
            <CommandProjectCanvas
              environmentId={hostEnvironmentId}
              commandThreadRef={commandThreadRef}
              project={selectedProject}
              connectedEnvironmentIds={connectedIds}
              canOperate={canOperate}
              onOpenCommandThread={() => setThreadPaneOpen(true)}
              onDeleteProject={(id) => void handleDeleteProject(id)}
            />
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
              <div className="flex size-12 items-center justify-center rounded-2xl border border-border/70 bg-card">
                <RadarIcon className="size-6 text-muted-foreground" />
              </div>
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-foreground">
                  {isRefreshing ? (
                    <T>Generating project views…</T>
                  ) : (
                    <T>No active project views yet</T>
                  )}
                </h2>
                <p className="max-w-md text-sm text-muted-foreground">
                  {isRefreshing ? (
                    <T>
                      Command is analyzing your active threads across all connected machines and
                      building visual one-pagers.
                    </T>
                  ) : (
                    <T>
                      Run a sweep to scan your active threads across machines and generate visual
                      status one-pagers for each project automatically.
                    </T>
                  )}
                </p>
              </div>
              <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
                {canOperate && state?.modelSelection !== null ? (
                  <Button size="sm" disabled={isRefreshing} onClick={() => void handleRefreshNow()}>
                    <RefreshIcon refreshing={isRefreshing} />
                    <span>
                      <T>Run sweep now</T>
                    </span>
                  </Button>
                ) : null}
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void navigate({ to: "/settings/command" })}
                >
                  <SettingsIcon className="size-3.5" />
                  <span>
                    <T>Configure agent &amp; model</T>
                  </span>
                </Button>
              </div>
            </div>
          )}
        </div>

        {threadPaneOpen ? (
          <CommandThreadPane
            environmentId={hostEnvironmentId}
            threadId={state?.threadId ?? null}
            canOperate={canOperate}
            startingThread={startingThread}
            onEnsureThread={() => void handleEnsureThread()}
            onResetThread={() => void handleResetThread()}
            onClose={() => setThreadPaneOpen(false)}
          />
        ) : null}
      </div>
    </main>
  );
}
