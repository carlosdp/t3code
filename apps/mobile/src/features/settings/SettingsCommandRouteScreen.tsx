import {
  useNavigation,
  type NavigationProp,
  type StaticScreenProps,
} from "@react-navigation/native";
import {
  AuthSettingsWriteScope,
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  PRIMARY_LOCAL_ENVIRONMENT_ID,
  type ModelSelection,
  type ServerSettingsPatch,
} from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react-native";
import { useMemo } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { AppText as Text } from "../../components/ui/AppText";
import { buildModelOptions, groupByProvider } from "../../lib/modelOptions";
import { resolveProviderOptionDescriptors } from "../../lib/providerOptions";
import { useEnvironmentServerConfig } from "../../state/entities";
import { useEnvironments } from "../../state/environments";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentsWithScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { ThreadSettingsPickerScreen } from "../threads/ThreadSettingsSheet";
import { useSettingsEnvironmentMenu } from "./components/SettingsEnvironmentFilterHeader";
import { SettingsRow } from "./components/SettingsRow";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";
import { useSettingsEnvironmentFilter } from "./settings-environment-filter";
import {
  planMobileScopedSettingsPatch,
  resolveMobileSettingsTargets,
  uniformMobileSetting,
} from "./settings-scoped-server";
import { useSettingsWriter } from "./useSettingsWriter";

const INTERVAL_OPTIONS = [2, 5, 10, 15, 30, 60] as const;

function formatModelSummary(selection: ModelSelection | null, gt: ReturnType<typeof useGT>) {
  if (!selection) return gt`Default model`;
  const effort = selection.options?.find(
    (option) =>
      option.id === "reasoningEffort" ||
      option.id === "effort" ||
      option.id === "reasoning" ||
      option.id === "variant" ||
      option.id === "thinking_level" ||
      option.id === "thought_level",
  );
  const effortSuffix =
    effort && typeof effort.value === "string" && effort.value.length > 0
      ? ` · ${effort.value}`
      : "";
  return `${selection.model}${effortSuffix}`;
}

type CommandSettingsRoutes = {
  SettingsCommandModel: { readonly environmentId?: EnvironmentId };
};

export function SettingsCommandRouteScreen() {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<NavigationProp<CommandSettingsRoutes>>();
  const environmentMenu = useSettingsEnvironmentMenu();
  const { selectedTargets } = useSettingsEnvironmentFilter();
  const writableEnvironments = useEnvironmentsWithScope(selectedTargets, AuthSettingsWriteScope);
  const targets = resolveMobileSettingsTargets(selectedTargets, null);
  const primaryTarget = targets[0] ?? null;
  const canWrite =
    targets.length > 0 &&
    targets.every((target) => writableEnvironments.has(target.environment.environmentId));
  const writeSettings = useSettingsWriter();

  const runRefreshNow = useAtomCommand(serverEnvironment.commandRefreshNow, {
    label: "command refresh",
  });
  const runResetThread = useAtomCommand(serverEnvironment.commandResetThread, {
    label: "command reset thread",
  });

  const enabled = uniformMobileSetting(targets, "commandEnabled");
  const interval = uniformMobileSetting(targets, "commandRefreshIntervalMinutes");
  const modelSelection =
    primaryTarget?.settings.commandModelSelection ?? DEFAULT_SERVER_SETTINGS.commandModelSelection;

  const patchTargets = (patch: ServerSettingsPatch) => {
    if (!canWrite) return;
    const writes = planMobileScopedSettingsPatch(targets, false, patch);
    if (writes.length > 0) void writeSettings(targets, writes);
  };

  return (
    <SettingsScreen title={gt`Command`} menus={environmentMenu ? [environmentMenu] : undefined}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{
          paddingBottom: Math.max(insets.bottom, 18) + 18,
        }}
      >
        <SettingsSection
          title={gt`Monitor`}
          footer={gt`Command keeps a persistent agent thread that monitors active work across connected machines and maintains visual-first project briefings.`}
        >
          <SettingsSwitchRow
            icon="square.grid.2x2"
            label={gt`Automatic monitoring`}
            disabled={!canWrite}
            value={enabled === true}
            onValueChange={(value) => patchTargets({ commandEnabled: value })}
          />
          <SettingsRow
            icon="robot"
            label={gt`Agent, model & reasoning`}
            value={formatModelSummary(modelSelection, gt)}
            disabled={!canWrite || primaryTarget === null}
            onPress={() => {
              if (!primaryTarget) return;
              navigation.navigate("SettingsCommandModel", {
                environmentId: primaryTarget.environment.environmentId,
              });
            }}
          />
        </SettingsSection>

        <SettingsSection title={gt`Refresh interval`}>
          {INTERVAL_OPTIONS.map((minutes) => (
            <ListChoiceRow
              key={minutes}
              label={minutes === 60 ? gt`Every hour` : gt`Every ${{ minutes }} minutes`}
              disabled={!canWrite}
              selected={interval === minutes}
              onPress={() => patchTargets({ commandRefreshIntervalMinutes: minutes })}
            />
          ))}
        </SettingsSection>

        {primaryTarget ? (
          <SettingsSection title={gt`Actions`}>
            <SettingsRow
              icon="arrow.clockwise"
              label={gt`Run sweep now`}
              onPress={() => {
                void runRefreshNow({
                  environmentId: primaryTarget.environment.environmentId,
                  input: { force: true },
                });
              }}
            />
            <SettingsRow
              icon="arrow.clockwise"
              label={gt`Reset Command thread`}
              onPress={() => {
                void runResetThread({
                  environmentId: primaryTarget.environment.environmentId,
                  input: {},
                });
              }}
            />
          </SettingsSection>
        ) : (
          <Text className="px-2 text-sm text-foreground-muted">
            <T>Connect an environment to configure Command.</T>
          </Text>
        )}
      </ScrollView>
    </SettingsScreen>
  );
}

export function SettingsCommandModelRouteScreen(
  props: StaticScreenProps<{ readonly environmentId?: EnvironmentId }>,
) {
  const gt = useGT();
  const navigation = useNavigation();
  const { environments } = useEnvironments();
  const fallbackId = environments.find(
    (env) => env.connection.phase === "connected",
  )?.environmentId;
  const environmentId: EnvironmentId =
    props.route.params?.environmentId ??
    fallbackId ??
    EnvironmentId.make(PRIMARY_LOCAL_ENVIRONMENT_ID);
  const config = useEnvironmentServerConfig(environmentId);
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, {
    label: "command model selection update",
  });

  const selectedModel =
    config?.settings.commandModelSelection ?? config?.settings.defaultModelSelection ?? null;
  const models = useMemo(
    () => buildModelOptions(config, selectedModel, undefined, null),
    [config, selectedModel],
  );
  const providerGroups = useMemo(() => groupByProvider(models), [models]);
  const selectedOption = models.find(
    (option) =>
      option.selection.instanceId === selectedModel?.instanceId &&
      option.selection.model === selectedModel.model,
  );
  const optionDescriptors = useMemo(
    () =>
      resolveProviderOptionDescriptors({
        capabilities: selectedOption?.capabilities,
        selections: selectedModel?.options,
      }),
    [selectedOption?.capabilities, selectedModel?.options],
  );

  if (!config) {
    return (
      <SettingsScreen title={gt`Command model`}>
        <Text className="p-5 text-base text-foreground-muted">
          <T>
            Environment <Var>{environmentId}</Var> is not connected.
          </T>
        </Text>
      </SettingsScreen>
    );
  }

  const saveModel = (next: ModelSelection) => {
    void updateSettings({
      environmentId,
      input: { patch: { commandModelSelection: next } },
    });
  };

  return (
    <ThreadSettingsPickerScreen
      environmentId={environmentId}
      projectId={null}
      cwd={null}
      providerGroups={providerGroups}
      selectedModel={selectedModel}
      prompt=""
      onPromptChange={() => undefined}
      onSelectModel={(option) => saveModel(option.selection)}
      optionDescriptors={optionDescriptors}
      onUpdateOptionSelections={(options) => {
        if (!selectedModel) return;
        saveModel({ ...selectedModel, options });
      }}
      runtimeMode="full-access"
      onUpdateRuntimeMode={() => undefined}
      onClose={() => navigation.goBack()}
    />
  );
}
