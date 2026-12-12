import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import {
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  IsoDateTime,
  PRIMARY_LOCAL_ENVIRONMENT_ID,
  ThreadId,
  isListedThreadLineage,
  type CommandObservedThread,
  type CommandProjectHealth,
  type CommandProjectView,
} from "@t3tools/contracts";
import type { HtmlRenderReference } from "@t3tools/shared/htmlRender";
import { AsyncResult } from "effect/reactivity";
import { Plural, T, msg, useGT, useMessages, Var, type Msg } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { Platform, Pressable, ScrollView, useWindowDimensions, View } from "react-native";

import { RelativeTime } from "../../components/RelativeTime";
import { AppBar } from "../../components/ui/AppBar";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Chip } from "../../components/ui/Chip";
import { EmptyState } from "../../components/ui/EmptyState";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { useBarOverlap, useContentBottomInset } from "../../components/ui/useBarInset";
import { useControlTheme } from "../../components/ui/useControlTheme";
import { cn } from "../../lib/cn";
import { useProjects, useThreadShells } from "../../state/entities";
import { useEnvironments } from "../../state/environments";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { WorkspaceConnectionTitle } from "../home/WorkspaceConnectionTitle";
import { SharedSlotTitle } from "../layout/workspace/SharedSlotTitle";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { openSettings } from "../settings/settings-navigation";
import { ThreadHtmlRender } from "../threads/HtmlRenderWebView";

const HEALTH_META: Readonly<
  Record<
    CommandProjectHealth,
    {
      readonly label: string | Msg;
      readonly dot: string;
      readonly lightBg: string;
      readonly lightText: string;
      readonly darkBg: string;
      readonly darkText: string;
    }
  >
> = {
  on_track: {
    label: msg`On track`,
    dot: "#10B981",
    lightBg: "rgba(16, 185, 129, 0.14)",
    lightText: "#047857",
    darkBg: "rgba(16, 185, 129, 0.22)",
    darkText: "#34D399",
  },
  active: {
    label: msg`Active`,
    dot: "#3B82F6",
    lightBg: "rgba(59, 130, 246, 0.14)",
    lightText: "#1D4ED8",
    darkBg: "rgba(59, 130, 246, 0.22)",
    darkText: "#60A5FA",
  },
  needs_attention: {
    label: msg`Needs attention`,
    dot: "#F59E0B",
    lightBg: "rgba(245, 158, 11, 0.16)",
    lightText: "#B45309",
    darkBg: "rgba(245, 158, 11, 0.22)",
    darkText: "#FBBF24",
  },
  blocked: {
    label: msg`Blocked`,
    dot: "#EF4444",
    lightBg: "rgba(239, 68, 68, 0.14)",
    lightText: "#B91C1C",
    darkBg: "rgba(239, 68, 68, 0.22)",
    darkText: "#F87171",
  },
  wrapping_up: {
    label: msg`Wrapping up`,
    dot: "#64748B",
    lightBg: "rgba(100, 116, 139, 0.14)",
    lightText: "#475569",
    darkBg: "rgba(148, 163, 184, 0.2)",
    darkText: "#CBD5E1",
  },
};

function ProjectViewCard(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId | null;
  readonly project: CommandProjectView;
  readonly frameWidth: number;
  readonly onOpenThread: (environmentId: EnvironmentId, threadId: ThreadId) => void;
}) {
  const m = useMessages();
  const { colors, colorScheme } = useControlTheme();
  const isDark = colorScheme === "dark";
  const health = HEALTH_META[props.project.health];
  const htmlRender: HtmlRenderReference | null =
    props.project.htmlAttachmentId !== null
      ? {
          attachmentId: props.project.htmlAttachmentId,
          title: props.project.title,
          height: props.project.htmlHeight ?? 480,
          ...(props.project.htmlHeights ? { heights: props.project.htmlHeights } : {}),
        }
      : null;
  const hasVisualCanvas = htmlRender !== null && props.threadId !== null;

  return (
    <View className="gap-3.5 px-4 pb-6">
      <View className="gap-2.5 rounded-2xl border border-border-subtle bg-card p-4">
        <View className="flex-row flex-wrap items-center justify-between gap-2">
          <View className="flex-row flex-wrap items-center gap-2">
            <View
              className="flex-row items-center gap-1.5 rounded-full px-2.5 py-1"
              style={{ backgroundColor: isDark ? health.darkBg : health.lightBg }}
            >
              <View className="h-2 w-2 rounded-full" style={{ backgroundColor: health.dot }} />
              <Text
                className="font-t3-semibold text-xs"
                style={{ color: isDark ? health.darkText : health.lightText }}
              >
                {m(health.label)}
              </Text>
            </View>
            {props.project.statusLabel ? (
              <Text className="text-xs text-foreground-secondary">{props.project.statusLabel}</Text>
            ) : null}
            {props.project.machineLabels.map((machine) => (
              <View
                key={machine}
                className="flex-row items-center gap-1 rounded-md border border-border-subtle bg-screen px-2 py-0.5"
              >
                <SymbolView
                  name="desktopcomputer"
                  size={11}
                  tintColorClassName="accent-foreground-muted"
                />
                <Text className="text-2xs text-foreground-secondary">{machine}</Text>
              </View>
            ))}
          </View>
          <Text className="text-xs text-foreground-muted">
            <RelativeTime timestamp={props.project.updatedAt} />
          </Text>
        </View>

        <View className="gap-0.5">
          <Text className="font-t3-bold text-xl text-foreground">{props.project.title}</Text>
          {props.project.tagline ? (
            <Text className="text-sm text-foreground-secondary">{props.project.tagline}</Text>
          ) : null}
        </View>

        {!hasVisualCanvas && props.project.summary ? (
          <Text className="text-sm leading-5 text-foreground-secondary">
            {props.project.summary}
          </Text>
        ) : null}

        {!hasVisualCanvas && props.project.metrics.length > 0 ? (
          <View className="flex-row flex-wrap gap-2 pt-1">
            {props.project.metrics.map((metric) => (
              <View
                key={`${metric.label}:${metric.value}`}
                className="min-w-[100px] flex-1 rounded-xl border border-border-subtle bg-screen px-3 py-2"
              >
                <Text
                  className="text-2xs uppercase tracking-wider text-foreground-muted"
                  numberOfLines={1}
                >
                  {metric.label}
                </Text>
                <View className="mt-0.5 flex-row items-baseline gap-1.5">
                  <Text className="font-t3-bold text-base text-foreground">{metric.value}</Text>
                  {metric.delta ? (
                    <Text className="text-xs font-t3-medium text-foreground-muted">
                      {metric.delta}
                    </Text>
                  ) : null}
                </View>
              </View>
            ))}
          </View>
        ) : null}
      </View>

      {hasVisualCanvas ? (
        <View className="overflow-hidden rounded-2xl border border-border-subtle bg-card p-1">
          <ThreadHtmlRender
            key={`${props.project.id}:${props.project.updatedAt}`}
            environmentId={props.environmentId}
            threadId={props.threadId!}
            render={htmlRender!}
            frameWidth={props.frameWidth}
            iconColor={colors["--color-foreground-muted"]}
          />
        </View>
      ) : null}

      {props.project.threads.length > 0 ? (
        <View className="gap-2">
          <Text className="px-1 font-t3-medium text-xs uppercase tracking-wider text-foreground-muted">
            <T>
              Active threads (<Var>{props.project.threads.length}</Var>)
            </T>
          </Text>
          <View className="overflow-hidden rounded-2xl border border-border-subtle bg-card">
            {props.project.threads.map((thread, index) => (
              <Pressable
                key={`${thread.environmentId}:${thread.threadId}`}
                accessibilityRole="button"
                className={cn(
                  "gap-1 px-4 py-3 active:bg-subtle",
                  index > 0 && "border-t border-border-subtle",
                )}
                onPress={() =>
                  props.onOpenThread(
                    EnvironmentId.make(thread.environmentId),
                    ThreadId.make(thread.threadId),
                  )
                }
              >
                <View className="flex-row items-center justify-between gap-2">
                  <Text
                    className="min-w-0 flex-1 font-t3-medium text-sm text-foreground"
                    numberOfLines={1}
                  >
                    {thread.threadTitle}
                  </Text>
                  <Text className="text-2xs text-foreground-muted" numberOfLines={1}>
                    {thread.environmentLabel}
                  </Text>
                </View>
                {thread.summary ? (
                  <Text className="text-xs text-foreground-secondary" numberOfLines={2}>
                    {thread.summary}
                  </Text>
                ) : null}
              </Pressable>
            ))}
          </View>
        </View>
      ) : null}
    </View>
  );
}

export function CommandScreen() {
  const gt = useGT();
  const navigation = useNavigation();
  const selectDetail = useSelectWorkspaceDetail();
  const { width } = useWindowDimensions();
  const topOverlap = useBarOverlap();
  const bottomInset = useContentBottomInset();
  const { environments } = useEnvironments();
  const allThreadShells = useThreadShells();
  const allProjects = useProjects();

  const connectedEnvironments = environments.filter(
    (env) => env.connection.phase === "connected" && env.serverConfig !== null,
  );
  const preferredEnv =
    connectedEnvironments.find((env) => env.environmentId === PRIMARY_LOCAL_ENVIRONMENT_ID) ??
    connectedEnvironments[0] ??
    null;
  const hostEnvironmentId: EnvironmentId | null = preferredEnv?.environmentId ?? null;
  const fallbackEnvironmentId = EnvironmentId.make(PRIMARY_LOCAL_ENVIRONMENT_ID);

  const commandResult = useAtomValue(
    serverEnvironment.commandLive({
      environmentId: hostEnvironmentId ?? fallbackEnvironmentId,
      input: {},
    }),
  );
  const state =
    hostEnvironmentId !== null && AsyncResult.isSuccess(commandResult) ? commandResult.value : null;

  const runRefreshNow = useAtomCommand(serverEnvironment.commandRefreshNow, {
    label: "command refresh",
  });
  const runSyncObserved = useAtomCommand(serverEnvironment.commandSyncObservedThreads, {
    label: "command sync observed threads",
    reportFailure: false,
  });

  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const lastSyncedFingerprintRef = useRef<string>("");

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
      const projectTitle = projectTitleMap.get(`${thread.environmentId}:${thread.projectId}`);
      observed.push({
        environmentId: thread.environmentId,
        environmentLabel: envLabelMap.get(thread.environmentId) ?? thread.environmentId,
        threadId: thread.id,
        threadTitle: thread.title,
        ...(projectTitle ? { projectTitle } : {}),
        ...(thread.branch ? { branch: thread.branch } : {}),
        phase,
        updatedAt: IsoDateTime.make(thread.updatedAt),
      });
    }
    return observed;
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- forwards remote active threads observed on other environments to the Command host
  useEffect(() => {
    if (hostEnvironmentId === null) return;
    const observed = collectObservedRemoteThreads();
    if (observed.length === 0) return;
    const fingerprint = observed
      .map((entry) => `${entry.environmentId}:${entry.threadId}:${entry.phase}:${entry.updatedAt}`)
      .join("|");
    if (fingerprint === lastSyncedFingerprintRef.current) return;
    lastSyncedFingerprintRef.current = fingerprint;
    void runSyncObserved({
      environmentId: hostEnvironmentId,
      input: { threads: observed },
    });
  });

  const projects = state?.projects ?? [];
  const activeProject =
    projects.find((project) => project.id === selectedProjectId) ?? projects[0] ?? null;

  const handleRefresh = () => {
    if (hostEnvironmentId === null) return;
    const observedRemoteThreads = collectObservedRemoteThreads();
    void runRefreshNow({
      environmentId: hostEnvironmentId,
      input: {
        force: true,
        ...(observedRemoteThreads.length > 0 ? { observedThreads: observedRemoteThreads } : {}),
      },
    });
  };

  const handleOpenThread = (environmentId: EnvironmentId, threadId: ThreadId) => {
    selectDetail({
      name: "Thread",
      params: { environmentId, threadId },
    });
  };

  const frameWidth = Math.max(280, Math.min(width - 40, 1140));
  const settings = preferredEnv?.serverConfig?.settings ?? DEFAULT_SERVER_SETTINGS;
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
    <View className="flex-1 bg-screen">
      {Platform.OS === "android" ? (
        <AppBar
          title={gt`Command`}
          titleContent={
            <WorkspaceConnectionTitle
              grow
              onPress={() => openSettings(navigation, "SettingsEnvironments")}
              brand={<SharedSlotTitle tab="command" />}
            />
          }
          actions={[
            ...(hostEnvironmentId !== null
              ? [
                  {
                    accessibilityLabel: gt`Refresh Command`,
                    icon: "arrow.clockwise" as const,
                    onPress: handleRefresh,
                  },
                ]
              : []),
            {
              accessibilityLabel: gt`Command settings`,
              icon: "gearshape" as const,
              onPress: () => openSettings(navigation, "SettingsCommand"),
            },
          ]}
        />
      ) : null}

      <ScreenScrollView
        contentInsetAdjustmentBehavior="never"
        contentContainerStyle={{ paddingTop: topOverlap + 10, paddingBottom: bottomInset + 84 }}
      >
        {hostEnvironmentId === null ? (
          <View className="px-6 py-16">
            <EmptyState
              title={gt`Connect an environment`}
              detail={gt`Command monitors running threads across your connected machines and builds live visual project briefings.`}
            />
          </View>
        ) : (
          <View className="gap-3.5">
            <View className="flex-row items-center justify-between gap-2 px-4">
              <View className="min-w-0 flex-1">
                <Text className="text-xs text-foreground-muted" numberOfLines={1}>
                  {state?.status === "refreshing" ? (
                    <T>Refreshing project views…</T>
                  ) : state ? (
                    <T>
                      <Plural
                        n={state.projects.length}
                        one={
                          <>
                            <Var>{state.projects.length}</Var> project
                          </>
                        }
                      >
                        <Var>{state.projects.length}</Var> projects
                      </Plural>{" "}
                      ·{" "}
                      <Plural
                        n={displayedActiveThreadCount}
                        one={
                          <>
                            <Var>{displayedActiveThreadCount}</Var> active thread
                          </>
                        }
                      >
                        <Var>{displayedActiveThreadCount}</Var> active threads
                      </Plural>{" "}
                      ·{" "}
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
                  ) : (
                    <T>Loading Command…</T>
                  )}
                </Text>
              </View>
              <View className="flex-row items-center gap-2">
                {state?.threadId ? (
                  <Chip
                    label={gt`Thread`}
                    onPress={() => handleOpenThread(hostEnvironmentId, state.threadId!)}
                  />
                ) : null}
                <Chip
                  label={state?.status === "refreshing" ? gt`Refreshing` : gt`Refresh`}
                  onPress={handleRefresh}
                />
                {Platform.OS !== "android" ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={gt`Command settings`}
                    hitSlop={8}
                    className="h-8 w-8 items-center justify-center rounded-full bg-subtle active:opacity-70"
                    onPress={() => openSettings(navigation, "SettingsCommand")}
                  >
                    <SymbolView
                      name="gearshape"
                      size={15}
                      tintColorClassName="accent-foreground-secondary"
                    />
                  </Pressable>
                ) : null}
              </View>
            </View>

            {projects.length > 0 ? (
              <>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={{ paddingHorizontal: 16, gap: 8 }}
                >
                  {projects.map((project) => {
                    const selected = activeProject?.id === project.id;
                    const health = HEALTH_META[project.health];
                    return (
                      <Pressable
                        key={project.id}
                        accessibilityRole="button"
                        accessibilityState={{ selected }}
                        className={cn(
                          "flex-row items-center gap-2 rounded-full border px-3.5 py-2",
                          selected
                            ? "border-primary bg-primary/15"
                            : "border-border-subtle bg-card",
                        )}
                        onPress={() => setSelectedProjectId(project.id)}
                      >
                        <View
                          className="h-2 w-2 rounded-full"
                          style={{ backgroundColor: health.dot }}
                        />
                        <Text
                          className={cn(
                            "text-sm font-t3-medium",
                            selected ? "text-primary" : "text-foreground",
                          )}
                          numberOfLines={1}
                        >
                          {project.title}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>

                {activeProject ? (
                  <ProjectViewCard
                    environmentId={hostEnvironmentId}
                    threadId={state?.threadId ?? null}
                    project={activeProject}
                    frameWidth={frameWidth}
                    onOpenThread={handleOpenThread}
                  />
                ) : null}
              </>
            ) : (
              <View className="px-6 py-12">
                <EmptyState
                  title={
                    settings.commandModelSelection === null
                      ? gt`Set up Command`
                      : gt`No active project views yet`
                  }
                  detail={
                    settings.commandModelSelection === null
                      ? gt`Pick an agent, model, and reasoning level in Command settings to start automatic visual project briefings.`
                      : gt`Run a sweep to scan your active threads across all machines and generate live project briefings.`
                  }
                  action={
                    <View className="mt-2 flex-row items-center gap-2">
                      <Chip label={gt`Run sweep now`} onPress={handleRefresh} />
                      <Chip
                        label={gt`Settings`}
                        onPress={() => openSettings(navigation, "SettingsCommand")}
                      />
                    </View>
                  }
                />
              </View>
            )}
          </View>
        )}
      </ScreenScrollView>
    </View>
  );
}
