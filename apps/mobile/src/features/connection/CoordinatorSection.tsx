import { useAtomValue } from "@effect/atom-react";
import {
  type ConnectionCatalogEntry,
  connectionCatalogDisplayUrl,
} from "@t3tools/client-runtime/connection";
import {
  type CoordinatorCandidateRoute,
  selectShareableCoordinatorUrl,
} from "@t3tools/client-runtime/state/coordinator";
import {
  isAtomCommandInterrupted,
  settleAsyncResult,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { CoordinatorStateResponse, EnvironmentId } from "@t3tools/contracts";
import { parsePushRelaySetupLink } from "@t3tools/shared/remote";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { msg, part, plural, useGT, useMessages } from "gt-react-native";
import { useEffect, useState } from "react";
import { Platform, Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import { environmentCatalog } from "../../connection/catalog";
import type { MessageResolver } from "../../i18n/messages";
import { runtime } from "../../lib/runtime";
import { useEnvironmentServerConfig } from "../../state/entities";
import { appAtomRegistry } from "../../state/atom-registry";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { environmentPresentations } from "../../state/presentation";
import { saveCoordinatorEnvironmentIdForBackground } from "../../widgets/coordinatorStorage";
import {
  clearCoordinatorApnsRelayCommand,
  clearCoordinatorUpstreamCommand,
  fetchCoordinatorStateCommand,
  inviteCoordinatorMemberCommand,
  revokeCoordinatorMemberCommand,
  setCoordinatorApnsRelayCommand,
  setCoordinatorRoleCommand,
  setCoordinatorUpstreamCommand,
} from "../agent-awareness/coordinatorClient";
import {
  canUseCoordinatorIosPush,
  refreshCoordinatorWidgetSnapshot,
  syncCoordinatorRegistration,
} from "../agent-awareness/coordinatorRegistration";
import { hasCloudPublicConfig } from "../cloud/publicConfig";
import { SettingsSection } from "../settings/components/SettingsSection";

type EnvironmentCoordinatorFetch =
  | { readonly kind: "ok"; readonly state: CoordinatorStateResponse }
  | { readonly kind: "unsupported" }
  | { readonly kind: "error" };

interface SavedDirectEnvironment {
  readonly entry: ConnectionCatalogEntry;
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly connected: boolean;
}

function candidateRoutesForEntry(
  entry: ConnectionCatalogEntry | undefined,
): ReadonlyArray<CoordinatorCandidateRoute> {
  if (!entry) return [];
  const profiles = [entry.profile, ...(entry.alternateRoutes?.map((route) => route.profile) ?? [])];
  const routes: CoordinatorCandidateRoute[] = [];
  for (const profileOption of profiles) {
    if (
      Option.isSome(profileOption) &&
      profileOption.value._tag === "BearerConnectionProfile" &&
      profileOption.value.authorization !== "t3-connect"
    ) {
      routes.push({
        httpBaseUrl: profileOption.value.httpBaseUrl,
        ...(profileOption.value.network ? { network: profileOption.value.network } : {}),
        ...(profileOption.value.learned ? { learned: profileOption.value.learned } : {}),
      });
    }
  }
  return routes;
}

function formatErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message;
  }
  return fallback;
}

function memberStatusLabel(input: {
  readonly connected: boolean;
  readonly fetchState: EnvironmentCoordinatorFetch | undefined;
  readonly coordinatorEnvironmentId: EnvironmentId;
  readonly isListedOnCoordinator: boolean;
  readonly resolve: MessageResolver;
}): string {
  const { resolve } = input;
  if (input.fetchState?.kind === "unsupported") {
    return resolve(msg("Update server"));
  }
  if (!input.connected) {
    return resolve(msg("Offline"));
  }
  const upstream = input.fetchState?.kind === "ok" ? input.fetchState.state.upstream : null;
  if (upstream && upstream.coordinatorEnvironmentId === input.coordinatorEnvironmentId) {
    if (upstream.status === "connected") {
      return resolve(msg({ context: "coordinator member connection state" })`Connected`);
    }
    return resolve(msg("Unreachable"));
  }
  if (input.isListedOnCoordinator) {
    return resolve(msg("Not connected"));
  }
  return resolve(msg("Not connected"));
}

async function fetchEnvironmentCoordinatorState(
  environmentId: EnvironmentId,
): Promise<EnvironmentCoordinatorFetch | null> {
  const result = await settleAsyncResult(() =>
    runtime.runPromiseExit(
      fetchCoordinatorStateCommand.run(appAtomRegistry, { environmentId, input: undefined }),
    ),
  );
  if (result._tag === "Failure") {
    return { kind: "error" };
  }
  if (result.value.kind === "disconnected") {
    return null;
  }
  if (result.value.kind === "unsupported") {
    return { kind: "unsupported" };
  }
  return { kind: "ok", state: result.value.state };
}

export function CoordinatorSection() {
  if (hasCloudPublicConfig()) {
    return null;
  }
  return <LocalCoordinatorSection />;
}

function LocalCoordinatorSection() {
  const gt = useGT();
  const m = useMessages();
  const catalog = useAtomValue(environmentCatalog.catalogValueAtom);
  const presentations = useAtomValue(environmentPresentations.presentationsAtom);
  const preferencesResult = useAtomValue(mobilePreferencesAtom);

  const [pickerOpen, setPickerOpen] = useState(false);
  const [stateByEnvironment, setStateByEnvironment] = useState<
    Readonly<Record<string, EnvironmentCoordinatorFetch>>
  >({});
  const [busyRole, setBusyRole] = useState(false);
  const [busyRelay, setBusyRelay] = useState(false);
  const [busyMemberId, setBusyMemberId] = useState<EnvironmentId | null>(null);
  const [connectingAll, setConnectingAll] = useState(false);

  const preferencesReady = AsyncResult.isSuccess(preferencesResult);
  const savedCoordinatorId = preferencesReady
    ? (preferencesResult.value.coordinatorEnvironmentId ?? null)
    : null;
  const summaryModel =
    useEnvironmentServerConfig(savedCoordinatorId)?.settings.textGenerationModelSelection.model;

  const savedEnvironments: SavedDirectEnvironment[] = [...catalog.entries.values()]
    .filter((entry) => entry.target._tag !== "RelayConnectionTarget")
    .map((entry) => {
      const environmentId = entry.target.environmentId;
      const connected = presentations.get(environmentId)?.connection.phase === "connected";
      return {
        entry,
        environmentId,
        label: entry.target.label,
        connected,
      };
    });

  const connectedIdsKey = savedEnvironments
    .filter((env) => env.connected)
    .map((env) => env.environmentId)
    .sort()
    .join("\n");

  const refreshStates = async (environmentIds: ReadonlyArray<EnvironmentId>) => {
    const entries = await Promise.all(
      environmentIds.map(async (environmentId) => {
        const fetched = await fetchEnvironmentCoordinatorState(environmentId);
        return [environmentId, fetched] as const;
      }),
    );
    setStateByEnvironment((previous) => {
      const next: Record<string, EnvironmentCoordinatorFetch> = { ...previous };
      for (const [environmentId, fetched] of entries) {
        if (fetched !== null) {
          next[environmentId] = fetched;
        }
      }
      return next;
    });
    return entries;
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches live Coordinator role/member state whenever connected environments change and auto-detects an existing Coordinator
  useEffect(() => {
    const ids = connectedIdsKey.split("\n").filter((id): id is EnvironmentId => id.length > 0);
    if (ids.length === 0) return;

    let cancelled = false;
    void (async () => {
      const entries = await Promise.all(
        ids.map(async (environmentId) => {
          const fetched = await fetchEnvironmentCoordinatorState(environmentId);
          return [environmentId, fetched] as const;
        }),
      );
      if (cancelled) return;
      setStateByEnvironment((previous) => {
        const next: Record<string, EnvironmentCoordinatorFetch> = { ...previous };
        for (const [environmentId, fetched] of entries) {
          if (fetched !== null) {
            next[environmentId] = fetched;
          }
        }
        return next;
      });

      if (preferencesReady && savedCoordinatorId === null) {
        const detected = entries.find(
          ([, fetched]) => fetched?.kind === "ok" && fetched.state.role === "coordinator",
        );
        if (detected) {
          const detectedId = detected[0];
          await settleAsyncResult(() =>
            runtime.runPromiseExit(
              saveMobilePreferences.run(appAtomRegistry, {
                coordinatorEnvironmentId: detectedId,
              }),
            ),
          );
          await saveCoordinatorEnvironmentIdForBackground(detectedId);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [connectedIdsKey, preferencesReady, savedCoordinatorId]);

  if (savedEnvironments.length === 0) {
    return null;
  }

  const selectedCoordinator =
    savedCoordinatorId === null
      ? null
      : (savedEnvironments.find((env) => env.environmentId === savedCoordinatorId) ?? null);
  const coordinatorFetch =
    savedCoordinatorId === null ? undefined : stateByEnvironment[savedCoordinatorId];
  const coordinatorState = coordinatorFetch?.kind === "ok" ? coordinatorFetch.state : null;
  const coordinatorConnected = selectedCoordinator?.connected === true;

  const otherEnvironments =
    savedCoordinatorId === null
      ? []
      : savedEnvironments.filter((env) => env.environmentId !== savedCoordinatorId);

  const memberIdsOnCoordinator = new Set(
    coordinatorState?.members.map((member) => member.environmentId) ?? [],
  );

  const isMemberConnected = (environmentId: EnvironmentId): boolean => {
    const fetchState = stateByEnvironment[environmentId];
    return (
      savedCoordinatorId !== null &&
      fetchState?.kind === "ok" &&
      fetchState.state.upstream?.coordinatorEnvironmentId === savedCoordinatorId &&
      fetchState.state.upstream.status === "connected"
    );
  };

  const isMemberLinked = (environmentId: EnvironmentId): boolean => {
    if (savedCoordinatorId === null) return false;
    const fetchState = stateByEnvironment[environmentId];
    return (
      memberIdsOnCoordinator.has(environmentId) ||
      (fetchState?.kind === "ok" &&
        fetchState.state.upstream?.coordinatorEnvironmentId === savedCoordinatorId)
    );
  };

  const connectableMembers =
    savedCoordinatorId !== null && coordinatorConnected && coordinatorState !== null
      ? otherEnvironments.filter(
          (env) =>
            env.connected &&
            stateByEnvironment[env.environmentId]?.kind !== "unsupported" &&
            !isMemberConnected(env.environmentId),
        )
      : [];

  const busy = busyRole || busyRelay || busyMemberId !== null || connectingAll;

  const persistCoordinatorId = async (nextId: EnvironmentId | null) => {
    await settleAsyncResult(() =>
      runtime.runPromiseExit(
        saveMobilePreferences.run(appAtomRegistry, { coordinatorEnvironmentId: nextId }),
      ),
    );
    await saveCoordinatorEnvironmentIdForBackground(nextId);
    if (Platform.OS === "ios") {
      if (nextId !== null) {
        void refreshCoordinatorWidgetSnapshot(nextId);
      }
      if (canUseCoordinatorIosPush()) {
        void syncCoordinatorRegistration({ coordinatorEnvironmentId: nextId, force: true });
      }
    }
  };

  const handleSelectCoordinator = (nextId: EnvironmentId | null) => {
    if (busy || nextId === savedCoordinatorId) {
      setPickerOpen(false);
      return;
    }
    setBusyRole(true);
    void (async () => {
      if (nextId === null) {
        if (savedCoordinatorId !== null) {
          const demote = await settleAsyncResult(() =>
            runtime.runPromiseExit(
              setCoordinatorRoleCommand.run(appAtomRegistry, {
                environmentId: savedCoordinatorId,
                input: { enabled: false },
              }),
            ),
          );
          if (demote._tag === "Failure" && !isAtomCommandInterrupted(demote)) {
            Dialog.alert(
              gt`Could not disable Coordinator`,
              formatErrorMessage(
                squashAtomCommandFailure(demote),
                gt`Could not update the Coordinator role on the server.`,
              ),
            );
          }
        }
        await persistCoordinatorId(null);
        setPickerOpen(false);
        const ids = savedEnvironments
          .filter((env) => env.connected)
          .map((env) => env.environmentId);
        await refreshStates(ids);
        return;
      }

      const promote = await settleAsyncResult(() =>
        runtime.runPromiseExit(
          setCoordinatorRoleCommand.run(appAtomRegistry, {
            environmentId: nextId,
            input: { enabled: true },
          }),
        ),
      );
      if (promote._tag === "Failure") {
        if (!isAtomCommandInterrupted(promote)) {
          Dialog.alert(
            gt`Could not enable Coordinator`,
            formatErrorMessage(
              squashAtomCommandFailure(promote),
              gt`Could not enable the Coordinator role on this server.`,
            ),
          );
        }
        return;
      }
      if (promote.value.kind === "unsupported") {
        Dialog.alert(
          gt`Server update required`,
          gt`Update this server to a newer version to use it as a Coordinator.`,
        );
        return;
      }
      if (promote.value.kind === "disconnected") {
        Dialog.alert(
          gt`Server offline`,
          gt`Connect to this server first to make it the Coordinator.`,
        );
        return;
      }

      if (savedCoordinatorId !== null && savedCoordinatorId !== nextId) {
        await settleAsyncResult(() =>
          runtime.runPromiseExit(
            setCoordinatorRoleCommand.run(appAtomRegistry, {
              environmentId: savedCoordinatorId,
              input: { enabled: false },
            }),
          ),
        );
      }

      await persistCoordinatorId(nextId);
      setPickerOpen(false);
      const ids = savedEnvironments.filter((env) => env.connected).map((env) => env.environmentId);
      await refreshStates(ids);
    })().finally(() => {
      setBusyRole(false);
    });
  };

  const connectSingleMember = async (
    coordinator: SavedDirectEnvironment,
    member: SavedDirectEnvironment,
  ): Promise<{ readonly ok: true } | { readonly ok: false; readonly message: string }> => {
    const latestCatalog = appAtomRegistry.get(environmentCatalog.catalogValueAtom);
    const coordinatorEntry =
      latestCatalog.entries.get(coordinator.environmentId) ?? coordinator.entry;
    const coordinatorUrl = selectShareableCoordinatorUrl(candidateRoutesForEntry(coordinatorEntry));
    if (coordinatorUrl === null) {
      return {
        ok: false,
        message: gt`${{ environment: coordinator.label }} only has a local loopback address. Pair it over Tailscale or LAN so other servers can reach it.`,
      };
    }

    const invite = await settleAsyncResult(() =>
      runtime.runPromiseExit(
        inviteCoordinatorMemberCommand.run(appAtomRegistry, {
          environmentId: coordinator.environmentId,
          input: {
            memberEnvironmentId: member.environmentId,
            memberLabel: member.label,
          },
        }),
      ),
    );
    if (invite._tag === "Failure") {
      return {
        ok: false,
        message: formatErrorMessage(
          squashAtomCommandFailure(invite),
          gt`Could not create an invite token on ${{ environment: coordinator.label }}.`,
        ),
      };
    }
    if (invite.value.kind === "disconnected") {
      return {
        ok: false,
        message: gt`${{ environment: coordinator.label }} is offline.`,
      };
    }
    if (invite.value.kind === "unsupported") {
      return {
        ok: false,
        message: gt`${{ environment: coordinator.label }} needs a server update.`,
      };
    }

    const memberToken = invite.value.memberToken;

    const setUpstream = await settleAsyncResult(() =>
      runtime.runPromiseExit(
        setCoordinatorUpstreamCommand.run(appAtomRegistry, {
          environmentId: member.environmentId,
          input: {
            coordinatorEnvironmentId: coordinator.environmentId,
            coordinatorLabel: coordinator.label,
            coordinatorUrl,
            memberToken,
          },
        }),
      ),
    );
    if (setUpstream._tag === "Failure") {
      return {
        ok: false,
        message: formatErrorMessage(
          squashAtomCommandFailure(setUpstream),
          gt`Could not connect ${{ environment: member.label }} to ${{ environment: coordinator.label }}.`,
        ),
      };
    }
    if (setUpstream.value.kind === "disconnected") {
      return {
        ok: false,
        message: gt`${{ environment: member.label }} is offline.`,
      };
    }
    if (setUpstream.value.kind === "unsupported") {
      return {
        ok: false,
        message: gt`${{ environment: member.label }} needs a server update.`,
      };
    }
    if (!setUpstream.value.result.ok || setUpstream.value.result.status !== "connected") {
      return {
        ok: false,
        message:
          setUpstream.value.result.error ??
          gt`${{ environment: member.label }} could not reach ${{ environment: coordinator.label }}.`,
      };
    }
    return { ok: true };
  };

  const handleToggleMember = (member: SavedDirectEnvironment, enabled: boolean) => {
    if (busy || selectedCoordinator === null) return;
    setBusyMemberId(member.environmentId);
    void (async () => {
      if (enabled) {
        const result = await connectSingleMember(selectedCoordinator, member);
        await refreshStates([selectedCoordinator.environmentId, member.environmentId]);
        if (!result.ok) {
          Dialog.alert(gt`Could not connect server`, result.message);
        }
        return;
      }

      if (member.connected) {
        await settleAsyncResult(() =>
          runtime.runPromiseExit(
            clearCoordinatorUpstreamCommand.run(appAtomRegistry, {
              environmentId: member.environmentId,
              input: undefined,
            }),
          ),
        );
      }
      if (selectedCoordinator.connected) {
        const revoke = await settleAsyncResult(() =>
          runtime.runPromiseExit(
            revokeCoordinatorMemberCommand.run(appAtomRegistry, {
              environmentId: selectedCoordinator.environmentId,
              input: member.environmentId,
            }),
          ),
        );
        if (revoke._tag === "Failure" && !isAtomCommandInterrupted(revoke)) {
          Dialog.alert(
            gt`Could not disconnect server`,
            formatErrorMessage(
              squashAtomCommandFailure(revoke),
              gt`Could not remove ${{ environment: member.label }} from ${{ environment: selectedCoordinator.label }}.`,
            ),
          );
        }
      }
      await refreshStates([selectedCoordinator.environmentId, member.environmentId]);
    })().finally(() => {
      setBusyMemberId(null);
    });
  };

  const handleConnectAll = () => {
    if (busy || selectedCoordinator === null || connectableMembers.length === 0) return;
    setConnectingAll(true);
    void (async () => {
      const failures: string[] = [];
      for (const member of connectableMembers) {
        const result = await connectSingleMember(selectedCoordinator, member);
        if (!result.ok) {
          failures.push(`${member.label}: ${result.message}`);
        }
      }
      await refreshStates([
        selectedCoordinator.environmentId,
        ...connectableMembers.map((member) => member.environmentId),
      ]);
      if (failures.length > 0) {
        Dialog.alert(gt`Some servers could not connect`, failures.join("\n"));
      }
    })().finally(() => {
      setConnectingAll(false);
    });
  };

  const handleConnectPushRelay = () => {
    if (busy || selectedCoordinator === null) return;
    void Dialog.prompt({
      title: gt`Connect push relay`,
      message: gt`Paste the push relay setup link for ${{ environment: selectedCoordinator.label }}.`,
      placeholder: "https://…/setup#token=…",
      initialValue: "",
      confirmText: gt`Connect`,
      onConfirm: (rawValue) => {
        const parsed = parsePushRelaySetupLink(rawValue);
        if (parsed === null) {
          Dialog.alert(
            gt`Invalid setup link`,
            gt`Paste a full push relay setup link including its token.`,
          );
          return;
        }
        setBusyRelay(true);
        void (async () => {
          const result = await settleAsyncResult(() =>
            runtime.runPromiseExit(
              setCoordinatorApnsRelayCommand.run(appAtomRegistry, {
                environmentId: selectedCoordinator.environmentId,
                input: { url: parsed.url, token: parsed.token },
              }),
            ),
          );
          if (result._tag === "Failure") {
            if (!isAtomCommandInterrupted(result)) {
              Dialog.alert(
                gt`Could not connect push relay`,
                formatErrorMessage(
                  squashAtomCommandFailure(result),
                  gt`Could not save the push relay on ${{ environment: selectedCoordinator.label }}.`,
                ),
              );
            }
            return;
          }
          if (result.value.kind !== "ok") {
            Dialog.alert(
              gt`Could not connect push relay`,
              result.value.kind === "unsupported"
                ? gt`Update ${{ environment: selectedCoordinator.label }} to a newer server version first.`
                : gt`${{ environment: selectedCoordinator.label }} is offline.`,
            );
            return;
          }
          if (!result.value.result.ok) {
            Dialog.alert(
              gt`Could not connect push relay`,
              result.value.result.error ?? gt`The push relay rejected this setup link.`,
            );
            return;
          }
          const nextState = result.value.result.state;
          setStateByEnvironment((previous) => ({
            ...previous,
            [selectedCoordinator.environmentId]: {
              kind: "ok",
              state: nextState,
            },
          }));
          if (Platform.OS === "ios" && canUseCoordinatorIosPush()) {
            void syncCoordinatorRegistration({
              coordinatorEnvironmentId: selectedCoordinator.environmentId,
              force: true,
            });
          }
        })().finally(() => {
          setBusyRelay(false);
        });
      },
    });
  };

  const handleDisconnectPushRelay = () => {
    if (busy || selectedCoordinator === null) return;
    void Dialog.confirm({
      title: gt`Disconnect push relay?`,
      message: gt`${{ environment: selectedCoordinator.label }} will stop sending iOS notifications through this relay.`,
      confirmText: gt`Disconnect`,
      destructive: true,
      onConfirm: () => {
        setBusyRelay(true);
        void (async () => {
          const result = await settleAsyncResult(() =>
            runtime.runPromiseExit(
              clearCoordinatorApnsRelayCommand.run(appAtomRegistry, {
                environmentId: selectedCoordinator.environmentId,
                input: undefined,
              }),
            ),
          );
          if (result._tag === "Failure") {
            if (!isAtomCommandInterrupted(result)) {
              Dialog.alert(
                gt`Could not disconnect push relay`,
                formatErrorMessage(
                  squashAtomCommandFailure(result),
                  gt`Could not remove the push relay from ${{ environment: selectedCoordinator.label }}.`,
                ),
              );
            }
            return;
          }
          if (result.value.kind === "ok") {
            const nextState = result.value.state;
            setStateByEnvironment((previous) => ({
              ...previous,
              [selectedCoordinator.environmentId]: {
                kind: "ok",
                state: nextState,
              },
            }));
          }
          if (Platform.OS === "ios" && canUseCoordinatorIosPush()) {
            void syncCoordinatorRegistration({
              coordinatorEnvironmentId: selectedCoordinator.environmentId,
              force: true,
            });
          }
        })().finally(() => {
          setBusyRelay(false);
        });
      },
    });
  };

  const handlePressPushRelay = () => {
    if (busy || selectedCoordinator === null || coordinatorState === null) return;
    const relay = coordinatorState.apnsRelay;
    if (relay?.source === "env") {
      Dialog.alert(
        gt`Push relay`,
        gt`Configured on ${{ environment: selectedCoordinator.label }} via server environment variables (${{ url: relay.url }}).`,
      );
      return;
    }
    if (relay?.source === "stored") {
      void Dialog.choose(relay.url, [
        { text: gt`Replace setup link`, onPress: () => handleConnectPushRelay() },
        {
          text: gt`Disconnect`,
          style: "destructive",
          onPress: () => handleDisconnectPushRelay(),
        },
      ]);
      return;
    }
    handleConnectPushRelay();
  };

  const summaries = preferencesReady ? (preferencesResult.value.spaceSummaries ?? "all") : "off";
  const coordinatorSubtitle =
    selectedCoordinator === null
      ? gt`Pick one always-on server for notifications and widgets`
      : !coordinatorConnected
        ? gt`Offline`
        : coordinatorFetch?.kind === "unsupported"
          ? gt`Update server`
          : coordinatorState !== null
            ? coordinatorState.apnsMode === "relay" || coordinatorState.apnsRelay != null
              ? gt`Push relay · ${plural(
                  { count: coordinatorState.registeredDeviceCount },
                  {
                    one: part`${{ count: coordinatorState.registeredDeviceCount }} device`,
                    other: part`${{ count: coordinatorState.registeredDeviceCount }} devices`,
                  },
                )} · ${plural(
                  { count: coordinatorState.members.length },
                  {
                    one: part`${{ count: coordinatorState.members.length }} member`,
                    other: part`${{ count: coordinatorState.members.length }} members`,
                  },
                )}`
              : coordinatorState.apnsConfigured
                ? gt`APNs ready · ${plural(
                    { count: coordinatorState.registeredDeviceCount },
                    {
                      one: part`${{ count: coordinatorState.registeredDeviceCount }} device`,
                      other: part`${{ count: coordinatorState.registeredDeviceCount }} devices`,
                    },
                  )} · ${plural(
                    { count: coordinatorState.members.length },
                    {
                      one: part`${{ count: coordinatorState.members.length }} member`,
                      other: part`${{ count: coordinatorState.members.length }} members`,
                    },
                  )}`
                : gt`APNs not configured · ${plural(
                    { count: coordinatorState.registeredDeviceCount },
                    {
                      one: part`${{ count: coordinatorState.registeredDeviceCount }} device`,
                      other: part`${{ count: coordinatorState.registeredDeviceCount }} devices`,
                    },
                  )} · ${plural(
                    { count: coordinatorState.members.length },
                    {
                      one: part`${{ count: coordinatorState.members.length }} member`,
                      other: part`${{ count: coordinatorState.members.length }} members`,
                    },
                  )}`
            : gt`Checking Coordinator status…`;

  return (
    <View className="mt-5 gap-3">
      <SettingsSection title={gt`Coordinator`}>
        <View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Coordinator server`}
            accessibilityState={{ expanded: pickerOpen, disabled: busy }}
            disabled={busy}
            className="flex-row items-center gap-3 p-4 active:opacity-70"
            onPress={() => setPickerOpen((open) => !open)}
          >
            <SymbolView name="server.rack" size={18} tintColorClassName="accent-foreground-muted" />
            <View className="min-w-0 flex-1 gap-0.5">
              <Text className="text-base font-t3-bold text-foreground">
                {gt`Coordinator server`}
              </Text>
              <Text className="text-xs text-foreground-muted" numberOfLines={2}>
                {coordinatorSubtitle}
              </Text>
            </View>
            <Text className="text-sm text-foreground-muted" numberOfLines={1}>
              {selectedCoordinator
                ? selectedCoordinator.label
                : gt({ context: "no coordinator selected" })`None`}
            </Text>
            <SymbolView
              name={pickerOpen ? "chevron.up" : "chevron.down"}
              size={12}
              tintColorClassName="accent-icon-muted"
            />
          </Pressable>
          {pickerOpen ? (
            <>
              <ListChoiceRow
                label={gt({ context: "no coordinator selected" })`None`}
                description={gt`Disable Coordinator aggregation and push routing`}
                selected={savedCoordinatorId === null}
                separated
                disabled={busy}
                onPress={() => void handleSelectCoordinator(null)}
              />
              {savedEnvironments.map((env) => {
                const fetchState = stateByEnvironment[env.environmentId];
                const isSelected = env.environmentId === savedCoordinatorId;
                const unsupported = fetchState?.kind === "unsupported";
                const url = connectionCatalogDisplayUrl(env.entry);
                const description = unsupported
                  ? gt`Update server`
                  : !env.connected
                    ? gt`Offline`
                    : (url ?? gt`Connected`);
                return (
                  <ListChoiceRow
                    key={env.environmentId}
                    label={env.label}
                    description={description}
                    selected={isSelected}
                    separated
                    disabled={busy || (!isSelected && (!env.connected || unsupported))}
                    onPress={() => void handleSelectCoordinator(env.environmentId)}
                  />
                );
              })}
            </>
          ) : null}
          {selectedCoordinator !== null && coordinatorConnected && coordinatorState !== null ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Push relay`}
              accessibilityState={{ disabled: busy }}
              disabled={busy}
              className="flex-row items-center gap-3 border-t border-border-subtle p-4 active:opacity-70"
              onPress={handlePressPushRelay}
            >
              <SymbolView
                name="bell.badge"
                size={18}
                tintColorClassName="accent-foreground-muted"
              />
              <View className="min-w-0 flex-1 gap-0.5">
                <Text className="text-base font-t3-bold text-foreground">{gt`Push relay`}</Text>
                <Text className="text-xs text-foreground-muted" numberOfLines={2}>
                  {busyRelay
                    ? gt`Updating…`
                    : coordinatorState.apnsRelay
                      ? coordinatorState.apnsRelay.url
                      : coordinatorState.apnsConfigured
                        ? gt`Using local APNs key on server`
                        : gt`Paste a setup link for iOS notifications without server APNs keys`}
                </Text>
              </View>
              <Text className="text-sm text-foreground-muted" numberOfLines={1}>
                {coordinatorState.apnsRelay?.source === "env"
                  ? gt`Env`
                  : coordinatorState.apnsRelay
                    ? gt`Connected`
                    : gt`Connect`}
              </Text>
              <SymbolView name="chevron.right" size={12} tintColorClassName="accent-icon-muted" />
            </Pressable>
          ) : null}
        </View>
      </SettingsSection>

      {Platform.OS === "ios" && selectedCoordinator && preferencesReady ? (
        <SettingsSection title={gt`Chat thought bubbles`}>
          <View>
            <Text className="px-4 py-3 text-sm text-foreground-muted">
              {gt`The coordinator uses its text generation model to summarize visible agents’ replies and questions.`}
              {summaryModel ? " · " + summaryModel : null}
            </Text>
            {(["all", "requests", "off"] as const).map((mode) => (
              <ListChoiceRow
                key={mode}
                label={
                  mode === "all"
                    ? gt`All updates`
                    : mode === "requests"
                      ? gt`Requests only`
                      : gt`Off`
                }
                selected={summaries === mode}
                separated
                onPress={() =>
                  void runtime.runPromiseExit(
                    saveMobilePreferences.run(appAtomRegistry, { spaceSummaries: mode }),
                  )
                }
              />
            ))}
            {summaries !== "off" ? (
              <View className="flex-row items-center gap-3 border-t border-border px-4 py-3">
                <Text className="flex-1 text-base text-foreground">{gt`Use model reasoning`}</Text>
                <ThemedSwitch
                  accessibilityLabel={gt`Use model reasoning`}
                  value={preferencesResult.value.spaceSummaryModelReasoning === true}
                  onValueChange={(enabled) =>
                    void runtime.runPromiseExit(
                      saveMobilePreferences.run(appAtomRegistry, {
                        spaceSummaryModelReasoning: enabled,
                      }),
                    )
                  }
                />
              </View>
            ) : null}
          </View>
        </SettingsSection>
      ) : null}

      {selectedCoordinator !== null && otherEnvironments.length > 0 ? (
        <View className="gap-3">
          <SettingsSection title={gt`Member servers`}>
            {otherEnvironments.map((member, index) => {
              const fetchState = stateByEnvironment[member.environmentId];
              const unsupported = fetchState?.kind === "unsupported";
              const linked = isMemberLinked(member.environmentId);
              const statusText = memberStatusLabel({
                connected: member.connected,
                fetchState,
                coordinatorEnvironmentId: selectedCoordinator.environmentId,
                isListedOnCoordinator: memberIdsOnCoordinator.has(member.environmentId),
                resolve: m,
              });
              const canEnable =
                coordinatorConnected &&
                coordinatorState !== null &&
                member.connected &&
                !unsupported;
              const canDisable = linked && (member.connected || coordinatorConnected);
              const switchDisabled = busy || (linked ? !canDisable : !canEnable);

              return (
                <View
                  key={member.environmentId}
                  className={
                    index > 0
                      ? "flex-row items-center gap-3 border-t border-border-subtle px-4 py-3"
                      : "flex-row items-center gap-3 px-4 py-3"
                  }
                >
                  <SymbolView
                    name="desktopcomputer"
                    size={16}
                    tintColorClassName="accent-foreground-muted"
                  />
                  <View className="min-w-0 flex-1 gap-0.5">
                    <Text className="text-base text-foreground" numberOfLines={1}>
                      {member.label}
                    </Text>
                    <Text className="text-xs text-foreground-muted" numberOfLines={1}>
                      {busyMemberId === member.environmentId ? gt`Updating…` : statusText}
                    </Text>
                  </View>
                  <ThemedSwitch
                    accessibilityLabel={gt`Connect ${{ environment: member.label }} to Coordinator`}
                    disabled={switchDisabled}
                    value={linked}
                    onValueChange={(next) => void handleToggleMember(member, next)}
                  />
                </View>
              );
            })}
          </SettingsSection>
          {connectableMembers.length >= 1 ? (
            <Button
              label={gt`Connect all`}
              tone="secondary"
              fullWidth
              loading={connectingAll}
              disabled={busy}
              onPress={() => void handleConnectAll()}
            />
          ) : null}
        </View>
      ) : null}

      <Text className="px-2 text-sm text-foreground-muted">
        {gt`One always-on server aggregates agent status, widgets, and iOS notifications across your tailnet.`}
      </Text>
    </View>
  );
}
