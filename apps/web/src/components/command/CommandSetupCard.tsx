import {
  DEFAULT_COMMAND_REFRESH_INTERVAL_MINUTES,
  type EnvironmentId,
  type ModelSelection,
  type ServerSettings,
} from "@t3tools/contracts";
import { createModelSelection, pickModelSelection } from "@t3tools/shared/model";
import { T, useGT, Var } from "gt-react";
import { PlayIcon, RadarIcon } from "lucide-react";
import { useState } from "react";

import { mergeEnvironmentSettings, useClientSettings } from "../../hooks/useSettings";
import { getCustomModelOptionsByInstance } from "../../modelSelection";
import { providerInstanceEntriesFor } from "../../providerInstances";
import { useEnvironmentProviders } from "../../state/environments";
import { EMPTY_SERVER_PROVIDERS } from "../../state/server";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import { TraitsPicker } from "../chat/TraitsPicker";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { COMMAND_REFRESH_INTERVAL_OPTIONS } from "./commandHealth";

export function CommandSetupCard(props: {
  readonly environmentId: EnvironmentId;
  readonly settings: ServerSettings;
  readonly canConfigure: boolean;
  readonly canOperate: boolean;
  readonly saving: boolean;
  readonly onSaveAndRun: (input: {
    readonly modelSelection: ModelSelection;
    readonly refreshIntervalMinutes: number;
  }) => void;
}) {
  const gt = useGT();
  const clientSettings = useClientSettings();
  const providersByEnvironment = useEnvironmentProviders();
  const providers = providersByEnvironment.get(props.environmentId) ?? EMPTY_SERVER_PROVIDERS;
  const entries = providerInstanceEntriesFor(providers, props.settings, null);
  const initialSelection =
    props.settings.commandModelSelection ??
    props.settings.defaultModelSelection ??
    props.settings.textGenerationModelSelection;

  const [selection, setSelection] = useState<ModelSelection>(initialSelection);
  const [intervalMinutes, setIntervalMinutes] = useState<number>(
    props.settings.commandRefreshIntervalMinutes ?? DEFAULT_COMMAND_REFRESH_INTERVAL_MINUTES,
  );

  const activeEntry = entries.find((entry) => entry.instanceId === selection.instanceId);
  const unifiedSettings = mergeEnvironmentSettings(props.settings, clientSettings);
  const modelOptions = getCustomModelOptionsByInstance(
    unifiedSettings,
    providers,
    selection.instanceId,
    selection.model,
  );

  return (
    <div className="flex flex-1 items-center justify-center overflow-y-auto scrollbar-gutter-both p-6">
      <div className="w-full max-w-xl rounded-2xl border border-border/70 bg-card/80 p-6 shadow-xs sm:p-7">
        <div className="flex items-center gap-3">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-border/70 bg-background">
            <RadarIcon className="size-5 text-foreground" />
          </div>
          <div>
            <h2 className="text-lg font-semibold tracking-tight text-foreground">
              <T>Set up Command</T>
            </h2>
            <p className="text-xs text-muted-foreground">
              <T>Live visual mission control across every active thread and machine</T>
            </p>
          </div>
        </div>

        <p className="mt-4 text-sm leading-relaxed text-muted-foreground">
          <T>
            Command runs a persistent monitor thread that watches all running threads across your
            machines, groups them into logical projects, and publishes visual one-pager briefings
            with graphs, status explainers, metrics, and recent visual artifacts.
          </T>
        </p>

        <div className="mt-5 space-y-4 rounded-xl border border-border/60 bg-background/60 p-4">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-xs font-medium text-foreground">
                <T>Agent, model &amp; reasoning</T>
              </p>
              <p className="text-xs text-muted-foreground">
                <T>Used by the persistent Command monitor thread</T>
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <ProviderModelPicker
                environmentId={props.environmentId}
                activeInstanceId={selection.instanceId}
                model={selection.model}
                lockedProvider={null}
                instanceEntries={entries}
                modelOptionsByInstance={modelOptions}
                triggerAriaLabel={gt`Command agent and model`}
                onInstanceModelChange={(instanceId, model) =>
                  setSelection((current) => pickModelSelection(current, instanceId, model))
                }
              />
              {activeEntry ? (
                <TraitsPicker
                  provider={activeEntry.driverKind}
                  models={activeEntry.models}
                  model={selection.model}
                  modelOptions={selection.options ?? []}
                  allowPromptInjectedEffort={false}
                  onModelOptionsChange={(options) =>
                    setSelection((current) =>
                      createModelSelection(current.instanceId, current.model, options),
                    )
                  }
                />
              ) : null}
            </div>
          </div>

          <div className="flex flex-col gap-2 border-t border-border/50 pt-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-xs font-medium text-foreground">
                <T>Auto-refresh interval</T>
              </p>
              <p className="text-xs text-muted-foreground">
                <T>Sweeps automatically when active threads change</T>
              </p>
            </div>
            <Select
              value={String(intervalMinutes)}
              onValueChange={(value) => {
                if (!value) return;
                const parsed = Number.parseInt(value, 10);
                if (!Number.isNaN(parsed)) setIntervalMinutes(parsed);
              }}
            >
              <SelectTrigger size="sm" aria-label={gt`Command refresh interval`}>
                <SelectValue>
                  {(value: string | null) =>
                    value ? (
                      <T>
                        Every <Var>{value}</Var> min
                      </T>
                    ) : null
                  }
                </SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                {COMMAND_REFRESH_INTERVAL_OPTIONS.map((minutes) => (
                  <SelectItem key={minutes} value={String(minutes)}>
                    <T>
                      Every <Var>{minutes}</Var> minutes
                    </T>
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </div>
        </div>

        <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
          <Button
            disabled={!props.canConfigure || !props.canOperate || props.saving}
            onClick={() =>
              props.onSaveAndRun({
                modelSelection: selection,
                refreshIntervalMinutes: intervalMinutes,
              })
            }
          >
            <PlayIcon className="size-3.5" />
            <span>
              {props.saving ? (
                <T>Starting Command…</T>
              ) : (
                <T>Enable Command &amp; run first sweep</T>
              )}
            </span>
          </Button>
        </div>
      </div>
    </div>
  );
}
