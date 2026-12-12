import { useAtomValue } from "@effect/atom-react";
import {
  DEFAULT_SERVER_SETTINGS,
  PRIMARY_LOCAL_ENVIRONMENT_ID,
  type EnvironmentId,
  type ModelSelection,
} from "@t3tools/contracts";
import { createModelSelection, pickModelSelection } from "@t3tools/shared/model";
import { useNavigate } from "@tanstack/react-router";
import { part, plural, T, useGT, useMessages, Var } from "gt-react";
import { ExternalLinkIcon, RadarIcon, RotateCcwIcon } from "lucide-react";
import { useRef } from "react";

import { getCustomModelOptionsByInstance } from "../../modelSelection";
import { providerInstanceEntriesFor } from "../../providerInstances";
import { useEnvironmentProviders, useEnvironments } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { formatRelativeTimeLabel } from "../../timestampFormat";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import { TraitsPicker } from "../chat/TraitsPicker";
import { Button } from "../ui/button";
import { RefreshIcon } from "../ui/refresh-icon";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";
import { resolveDefaultModelSettingsPresentation } from "./ProjectDefaultsSettings.logic";
import {
  SETTINGS_PICKER_TRIGGER_CLASSNAME,
  SettingResetButton,
  SettingsPageContainer,
  SettingsRow,
  SettingsSection,
} from "./settingsLayout";
import { useSettingsScope } from "./SettingsScopeContext";
import { useSearchableSetting } from "./settingsSearch";
import { useScopedModelDisabledReason } from "./useScopedModelAvailability";
import {
  useScopedSettings,
  useScopedSettingsMixed,
  useUpdateScopedSettings,
} from "./useScopedSettings";

const REFRESH_INTERVAL_OPTIONS = [2, 5, 10, 15, 30, 60] as const;

export function CommandSettings() {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const searchableSetting = useSearchableSetting();
  const { target, targets, connectedEnvironments } = useSettingsScope();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const { environments } = useEnvironments();
  const providersByEnvironment = useEnvironmentProviders();
  const editedInstructions = useRef(false);

  const representative =
    (target
      ? environments.find((environment) => environment.environmentId === target.environmentId)
      : undefined) ??
    connectedEnvironments.find((env) => env.environmentId === PRIMARY_LOCAL_ENVIRONMENT_ID) ??
    connectedEnvironments[0];

  const hostEnvironmentId: EnvironmentId | null = representative?.environmentId ?? null;
  const providers =
    (representative?.serverConfig
      ? providersByEnvironment.get(representative.environmentId)
      : undefined) ?? EMPTY_SERVER_PROVIDERS;
  const entries = providerInstanceEntriesFor(providers, settings, null);
  const fallbackPresentation = resolveDefaultModelSettingsPresentation(
    {
      entries,
      providers,
      settings,
      projectId: null,
    },
    m,
  );
  const effectiveSelection = settings.commandModelSelection ?? fallbackPresentation.selection;
  const activeEntry = entries.find((entry) => entry.instanceId === effectiveSelection?.instanceId);
  const modelOptions = getCustomModelOptionsByInstance(
    settings,
    providers,
    effectiveSelection?.instanceId,
    effectiveSelection?.model,
  );

  const mixedEnabled = useScopedSettingsMixed(["commandEnabled"]);
  const mixedModel = useScopedSettingsMixed(["commandModelSelection"]);
  const mixedInterval = useScopedSettingsMixed(["commandRefreshIntervalMinutes"]);
  const mixedInstructions = useScopedSettingsMixed(["commandInstructions"]);

  const modelDisabledReason = useScopedModelDisabledReason(settings, entries);
  const effortDisabledReason = effectiveSelection
    ? modelDisabledReason(effectiveSelection.instanceId, effectiveSelection.model)
    : null;

  const commandQuery = useEnvironmentQuery(
    hostEnvironmentId !== null
      ? serverEnvironment.commandLive({ environmentId: hostEnvironmentId, input: {} })
      : null,
    m,
  );
  const commandState = commandQuery.data ?? null;
  const canOperate = useAtomValue(
    serverEnvironment.commandRefreshNow.permissionAtom(hostEnvironmentId),
  );
  const runRefreshNow = useAtomCommand(serverEnvironment.commandRefreshNow, {
    label: "command refresh",
  });
  const runResetThread = useAtomCommand(serverEnvironment.commandResetThread, {
    label: "command reset thread",
  });

  const scopeKey = targets.map((entry) => `${entry.environmentId}:${entry.projectId}`).join(",");

  const setCommandModel = (value: ModelSelection | null) => {
    const reason = value ? modelDisabledReason(value.instanceId, value.model) : null;
    if (reason) {
      toastManager.add({
        type: "error",
        title: gt`Command model not saved`,
        description: reason,
      });
      return;
    }
    updateSettings({ commandModelSelection: value });
  };

  const handleRefreshNow = async () => {
    if (hostEnvironmentId === null) return;
    const result = await runRefreshNow({
      environmentId: hostEnvironmentId,
      input: { force: true },
    });
    if (result._tag === "Success") {
      toastManager.add({
        type: "info",
        title: gt`Command sweep started`,
        description: gt`Refreshing visual project views across active threads.`,
      });
    }
  };

  const handleResetThread = async () => {
    if (hostEnvironmentId === null) return;
    const result = await runResetThread({
      environmentId: hostEnvironmentId,
      input: {},
    });
    if (result._tag === "Success") {
      toastManager.add({
        type: "info",
        title: gt`Command thread reset`,
        description: gt`The next sweep will start a fresh persistent Command thread.`,
      });
    }
  };

  const intervalLabel = (minutes: number) =>
    minutes === 60 ? gt`Every hour` : gt`Every ${{ minutes }} min`;

  const commandThreadCount = commandState
    ? Math.max(
        commandState.activeThreadCount,
        new Set(
          commandState.projects.flatMap((p) =>
            p.threads.map((t) => `${t.environmentId}:${t.threadId}`),
          ),
        ).size,
      )
    : 0;

  return (
    <SettingsPageContainer>
      <SettingsSection id="command-monitor" title={gt`Command monitor`}>
        <SettingsRow
          serverScoped
          settingKeys={["commandEnabled"]}
          mixed={mixedEnabled}
          {...searchableSetting("command-monitoring")}
          description={gt`Automatically sweep active threads across all connected machines and maintain live visual project views.`}
          resetAction={
            settings.commandEnabled !== DEFAULT_SERVER_SETTINGS.commandEnabled ? (
              <SettingResetButton
                ariaLabel={gt`Reset Command monitoring to default`}
                onClick={() =>
                  updateSettings({ commandEnabled: DEFAULT_SERVER_SETTINGS.commandEnabled })
                }
              />
            ) : null
          }
          control={
            <Switch
              aria-label={gt`Enable Command monitoring`}
              mixed={mixedEnabled}
              checked={mixedEnabled ? false : settings.commandEnabled}
              onCheckedChange={(checked) => updateSettings({ commandEnabled: Boolean(checked) })}
            />
          }
        />

        <SettingsRow
          serverScoped
          settingKeys={["commandModelSelection"]}
          mixed={mixedModel}
          {...searchableSetting("command-model")}
          description={gt`Agent, model, and reasoning effort used by the persistent Command thread when synthesizing project views.`}
          status={
            mixedModel
              ? gt`Values differ across environments. Select one environment or choose a shared model to edit effort.`
              : effortDisabledReason
          }
          resetAction={
            mixedModel || settings.commandModelSelection !== null ? (
              <SettingResetButton
                ariaLabel={gt`Reset Command model to default`}
                tooltip={gt`Use default thread model`}
                onClick={() => setCommandModel(null)}
              />
            ) : null
          }
          control={
            effectiveSelection ? (
              <div className="flex min-w-0 flex-wrap items-center justify-end gap-1.5">
                <ProviderModelPicker
                  environmentId={representative?.environmentId ?? null}
                  activeInstanceId={effectiveSelection.instanceId}
                  model={effectiveSelection.model}
                  lockedProvider={null}
                  instanceEntries={entries}
                  modelOptionsByInstance={modelOptions}
                  triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
                  triggerAriaLabel={gt`Command model`}
                  {...(mixedModel
                    ? { triggerLabel: gt({ context: "values differ across targets" })`Mixed` }
                    : settings.commandModelSelection === null
                      ? {
                          triggerLabel: gt`Default (${{ model: effectiveSelection.model }})`,
                        }
                      : {})}
                  getModelDisabledReason={modelDisabledReason}
                  onOpenProviderSetup={(instanceId) => {
                    if (representative) {
                      void navigate({
                        to: "/settings/providers",
                        search: { environmentId: representative.environmentId, instanceId },
                      });
                    }
                  }}
                  onInstanceModelChange={(instanceId, model) =>
                    setCommandModel(
                      pickModelSelection(
                        mixedModel ? null : settings.commandModelSelection,
                        instanceId,
                        model,
                      ),
                    )
                  }
                />
                {!mixedModel && !effortDisabledReason && activeEntry ? (
                  <TraitsPicker
                    provider={activeEntry.driverKind}
                    models={activeEntry.models}
                    model={effectiveSelection.model}
                    modelOptions={effectiveSelection.options ?? []}
                    allowPromptInjectedEffort={false}
                    triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
                    onModelOptionsChange={(options) =>
                      setCommandModel(
                        createModelSelection(
                          effectiveSelection.instanceId,
                          effectiveSelection.model,
                          options,
                        ),
                      )
                    }
                  />
                ) : null}
              </div>
            ) : (
              <span className="text-sm text-muted-foreground">
                <T>No providers available</T>
              </span>
            )
          }
        />

        <SettingsRow
          serverScoped
          settingKeys={["commandRefreshIntervalMinutes"]}
          mixed={mixedInterval}
          {...searchableSetting("command-refresh-interval")}
          description={gt`How often Command checks for new thread activity and refreshes active project views.`}
          resetAction={
            mixedInterval ||
            settings.commandRefreshIntervalMinutes !==
              DEFAULT_SERVER_SETTINGS.commandRefreshIntervalMinutes ? (
              <SettingResetButton
                ariaLabel={gt`Reset Command refresh interval to default`}
                onClick={() =>
                  updateSettings({
                    commandRefreshIntervalMinutes:
                      DEFAULT_SERVER_SETTINGS.commandRefreshIntervalMinutes,
                  })
                }
              />
            ) : null
          }
          control={
            <Select
              value={mixedInterval ? null : String(settings.commandRefreshIntervalMinutes)}
              onValueChange={(value) => {
                const parsed = Number(value);
                if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 180) {
                  updateSettings({ commandRefreshIntervalMinutes: parsed });
                }
              }}
            >
              <SelectTrigger size="sm" aria-label={gt`Command refresh interval`}>
                <SelectValue>
                  {(value: string | null) =>
                    value !== null && Number.isFinite(Number(value))
                      ? intervalLabel(Number(value))
                      : gt({ context: "values differ across targets" })`Mixed`
                  }
                </SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                {REFRESH_INTERVAL_OPTIONS.map((minutes) => (
                  <SelectItem key={minutes} value={String(minutes)}>
                    {intervalLabel(minutes)}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          }
        />

        <SettingsRow
          serverScoped
          settingKeys={["commandInstructions"]}
          mixed={mixedInstructions}
          {...searchableSetting("command-instructions")}
          description={gt`Optional guidance appended to every Command sweep for grouping projects or emphasizing specific charts and metrics.`}
          resetAction={
            mixedInstructions || settings.commandInstructions !== "" ? (
              <SettingResetButton
                ariaLabel={gt`Reset Command instructions to default`}
                onClick={() => updateSettings({ commandInstructions: "" })}
              />
            ) : null
          }
        >
          <div className="mt-3 max-w-2xl pb-3.5">
            <Textarea
              key={`${scopeKey}:${mixedInstructions}:${settings.commandInstructions}`}
              aria-label={gt`Command instructions`}
              onChange={() => {
                editedInstructions.current = true;
              }}
              rows={4}
              defaultValue={mixedInstructions ? "" : settings.commandInstructions}
              placeholder={
                mixedInstructions
                  ? gt`Mixed. Enter instructions to apply to all selected environments.`
                  : gt`Group work by product initiative. Highlight benchmark graphs, rollout risks, and visual previews at the top of each project view.`
              }
              onBlur={(event) => {
                const value = event.target.value.trim();
                if (
                  editedInstructions.current &&
                  (mixedInstructions || value !== settings.commandInstructions)
                ) {
                  updateSettings({ commandInstructions: value });
                }
                editedInstructions.current = false;
              }}
            />
          </div>
        </SettingsRow>
      </SettingsSection>

      <SettingsSection id="command-status" title={gt`Persistent thread`}>
        <SettingsRow
          id="command-thread-controls"
          title={gt`Command workspace`}
          description={
            commandState
              ? commandState.lastRefreshedAt
                ? gt`Tracking ${plural({ projectCount: commandState.projects.length }, { one: part`${{ projectCount: commandState.projects.length }} project view`, other: part`${{ projectCount: commandState.projects.length }} project views` })} across ${plural({ threadCount: commandThreadCount }, { one: part`${{ threadCount: commandThreadCount }} active thread`, other: part`${{ threadCount: commandThreadCount }} active threads` })}. Last updated ${{ updated: formatRelativeTimeLabel(commandState.lastRefreshedAt, undefined, m) }}.`
                : gt`Tracking ${plural({ projectCount: commandState.projects.length }, { one: part`${{ projectCount: commandState.projects.length }} project view`, other: part`${{ projectCount: commandState.projects.length }} project views` })} across ${plural({ threadCount: commandThreadCount }, { one: part`${{ threadCount: commandThreadCount }} active thread`, other: part`${{ threadCount: commandThreadCount }} active threads` })}.`
              : gt`Manage the persistent agent thread that maintains your Command views.`
          }
          control={
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button size="sm" variant="outline" onClick={() => void navigate({ to: "/command" })}>
                <RadarIcon className="size-3.5" />
                <span>
                  <T>Open Command</T>
                </span>
                <ExternalLinkIcon className="size-3" />
              </Button>
              {hostEnvironmentId !== null ? (
                <>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!canOperate || commandState?.status === "refreshing"}
                    onClick={() => void handleRefreshNow()}
                  >
                    <RefreshIcon
                      className="size-3.5"
                      refreshing={commandState?.status === "refreshing"}
                    />
                    <span>
                      <T>Run sweep now</T>
                    </span>
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!canOperate || commandState?.threadId === null}
                    onClick={() => void handleResetThread()}
                  >
                    <RotateCcwIcon className="size-3.5" />
                    <span>
                      <T>Reset thread</T>
                    </span>
                  </Button>
                </>
              ) : null}
            </div>
          }
        >
          {commandState?.lastError ? (
            <p className="mt-2 pb-3 text-xs text-destructive">
              <T>
                Last sweep error: <Var>{commandState.lastError}</Var>
              </T>
            </p>
          ) : null}
        </SettingsRow>
      </SettingsSection>
    </SettingsPageContainer>
  );
}
