import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  CoordinatorMemberSummary,
  CoordinatorStateResponse,
} from "@t3tools/contracts/environmentHttp";
import { resolveEnvironmentMachineKind } from "@t3tools/contracts/server";
import { parsePushRelaySetupLink } from "@t3tools/shared/remote";
import { RefreshCwIcon } from "lucide-react";
import { T, mSource, part, plural, useGT } from "gt-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import type { MessageResolver } from "~/i18n/messages";
import {
  clearCoordinatorApnsRelayCommand,
  clearCoordinatorUpstreamCommand,
  fetchCoordinatorStateCommand,
  inviteCoordinatorMemberCommand,
  revokeCoordinatorMemberCommand,
  selectShareableCoordinatorUrlForEnvironment,
  setCoordinatorApnsRelayCommand,
  setCoordinatorRoleCommand,
  setCoordinatorUpstreamCommand,
} from "~/state/coordinator";
import type { EnvironmentPresentation } from "~/state/environments";
import { useAtomCommand } from "~/state/use-atom-command";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Spinner } from "../ui/spinner";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { EnvironmentRow, EnvironmentTransportLabel } from "./EnvironmentRow";
import { SettingsRow, SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

const COORDINATOR_NONE = "coordinator:none";

export type CoordinatorEnvironmentProbe =
  | { readonly kind: "loading" }
  | { readonly kind: "disconnected" }
  | { readonly kind: "unsupported" }
  | { readonly kind: "error"; readonly message: string }
  | { readonly kind: "ok"; readonly state: CoordinatorStateResponse };

export type CoordinatorMemberStatus =
  | { readonly kind: "loading"; readonly isLinked: boolean; readonly detail: null }
  | { readonly kind: "connected"; readonly isLinked: true; readonly detail: null }
  | { readonly kind: "not-connected"; readonly isLinked: false; readonly detail: null }
  | { readonly kind: "offline"; readonly isLinked: boolean; readonly detail: null }
  | { readonly kind: "unreachable"; readonly isLinked: boolean; readonly detail: string | null }
  | { readonly kind: "unauthorized"; readonly isLinked: true; readonly detail: string | null }
  | { readonly kind: "unsupported"; readonly isLinked: boolean; readonly detail: null };

export function resolveCoordinatorMemberStatus(input: {
  readonly coordinatorEnvironmentId: EnvironmentId;
  readonly coordinatorMembers: ReadonlyArray<CoordinatorMemberSummary>;
  readonly memberEnvironmentId: EnvironmentId;
  readonly memberConnected: boolean;
  readonly memberProbe: CoordinatorEnvironmentProbe | undefined;
}): CoordinatorMemberStatus {
  const coordinatorRecord =
    input.coordinatorMembers.find((member) => member.environmentId === input.memberEnvironmentId) ??
    null;
  if (!input.memberConnected) {
    return { kind: "offline", isLinked: coordinatorRecord !== null, detail: null };
  }
  const probe = input.memberProbe;
  if (probe === undefined || probe.kind === "loading") {
    return { kind: "loading", isLinked: coordinatorRecord !== null, detail: null };
  }
  if (probe.kind === "unsupported") {
    return { kind: "unsupported", isLinked: coordinatorRecord !== null, detail: null };
  }
  if (probe.kind === "disconnected") {
    return { kind: "offline", isLinked: coordinatorRecord !== null, detail: null };
  }
  if (probe.kind === "error") {
    return { kind: "unreachable", isLinked: coordinatorRecord !== null, detail: probe.message };
  }
  const upstream = probe.state.upstream;
  if (upstream !== null && upstream.coordinatorEnvironmentId === input.coordinatorEnvironmentId) {
    if (upstream.status === "connected") {
      return { kind: "connected", isLinked: true, detail: null };
    }
    if (upstream.status === "unauthorized") {
      return { kind: "unauthorized", isLinked: true, detail: upstream.lastError };
    }
    return { kind: "unreachable", isLinked: true, detail: upstream.lastError };
  }
  return { kind: "not-connected", isLinked: false, detail: null };
}

export function findActiveCoordinator<T extends Pick<EnvironmentPresentation, "environmentId">>(
  connectedEnvironments: ReadonlyArray<T>,
  probes: Readonly<Record<string, CoordinatorEnvironmentProbe>>,
): { readonly environment: T; readonly state: CoordinatorStateResponse } | null {
  for (const environment of connectedEnvironments) {
    const probe = probes[environment.environmentId];
    if (probe?.kind === "ok" && probe.state.role === "coordinator") {
      return { environment, state: probe.state };
    }
  }
  return null;
}

export function selectConnectableCoordinatorMembers<T>(
  entries: ReadonlyArray<{ readonly environment: T; readonly status: CoordinatorMemberStatus }>,
): ReadonlyArray<{ readonly environment: T; readonly status: CoordinatorMemberStatus }> {
  return entries.filter(
    ({ status }) => status.kind === "not-connected" || status.kind === "unauthorized",
  );
}

function coordinatorFailureMessage(
  cause: unknown,
  fallback: string,
  resolveMessage: MessageResolver = mSource,
): string {
  if (cause instanceof Error) {
    return errorDisplayMessage(cause, resolveMessage) ?? cause.message;
  }
  return fallback;
}

function memberStatusBadgeVariant(kind: CoordinatorMemberStatus["kind"]) {
  switch (kind) {
    case "connected":
      return "success" as const;
    case "unreachable":
      return "error" as const;
    case "unauthorized":
      return "warning" as const;
    case "not-connected":
      return "secondary" as const;
    case "offline":
    case "unsupported":
    case "loading":
      return "outline" as const;
  }
}

export function CoordinatorSettings({
  environments,
}: {
  readonly environments: ReadonlyArray<EnvironmentPresentation>;
}) {
  const searchableSetting = useSearchableSetting();
  const gt = useGT();
  const fetchState = useAtomCommand(fetchCoordinatorStateCommand, { reportFailure: false });
  const setRole = useAtomCommand(setCoordinatorRoleCommand, { reportFailure: false });
  // Invite and upstream requests carry an ephemeral member token; keep them out of console logs.
  const inviteMember = useAtomCommand(inviteCoordinatorMemberCommand, {
    reportFailure: false,
    reportDefect: false,
  });
  const revokeMember = useAtomCommand(revokeCoordinatorMemberCommand, { reportFailure: false });
  const setUpstream = useAtomCommand(setCoordinatorUpstreamCommand, {
    reportFailure: false,
    reportDefect: false,
  });
  const clearUpstream = useAtomCommand(clearCoordinatorUpstreamCommand, { reportFailure: false });
  // Push relay setup carries a bearer token; keep it out of console logs.
  const setApnsRelay = useAtomCommand(setCoordinatorApnsRelayCommand, {
    reportFailure: false,
    reportDefect: false,
  });
  const clearApnsRelay = useAtomCommand(clearCoordinatorApnsRelayCommand, { reportFailure: false });

  const [probes, setProbes] = useState<Readonly<Record<string, CoordinatorEnvironmentProbe>>>({});
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [isUpdatingRole, setIsUpdatingRole] = useState(false);
  const [isUpdatingRelay, setIsUpdatingRelay] = useState(false);
  const [relayLinkInput, setRelayLinkInput] = useState("");
  const [relayError, setRelayError] = useState<string | null>(null);
  const [isConnectingAll, setIsConnectingAll] = useState(false);
  const [busyMemberIds, setBusyMemberIds] = useState<ReadonlySet<EnvironmentId>>(() => new Set());
  const [actionError, setActionError] = useState<string | null>(null);
  const refreshSeqRef = useRef(0);

  const connectedEnvironments = environments.filter(
    (environment) => environment.connection.phase === "connected",
  );
  const connectedKey = connectedEnvironments
    .map((environment) => environment.environmentId)
    .join("\n");

  const fetchProbesForTargets = async (
    targets: ReadonlyArray<EnvironmentPresentation>,
  ): Promise<Readonly<Record<string, CoordinatorEnvironmentProbe>>> => {
    if (targets.length === 0) return {};
    const results = await Promise.all(
      targets.map(async (environment) => {
        const result = await fetchState({
          environmentId: environment.environmentId,
          input: undefined,
        });
        if (result._tag === "Success") {
          return [environment.environmentId, result.value] as const;
        }
        if (isAtomCommandInterrupted(result)) {
          return [environment.environmentId, { kind: "disconnected" as const }] as const;
        }
        const message = coordinatorFailureMessage(
          squashAtomCommandFailure(result),
          gt`Could not reach Coordinator status.`,
        );
        return [environment.environmentId, { kind: "error" as const, message }] as const;
      }),
    );
    const nextProbes: Record<string, CoordinatorEnvironmentProbe> = {};
    for (const [environmentId, probe] of results) {
      nextProbes[environmentId] = probe;
    }
    return nextProbes;
  };

  const probeConnectedEnvironments = async (
    targets: ReadonlyArray<EnvironmentPresentation>,
    options: { readonly clearError?: boolean } = {},
  ) => {
    const seq = ++refreshSeqRef.current;
    if (options.clearError) setActionError(null);
    if (targets.length === 0) {
      setProbes({});
      setIsRefreshing(false);
      setHasLoaded(true);
      return;
    }
    setIsRefreshing(true);
    const nextProbes = await fetchProbesForTargets(targets);
    if (refreshSeqRef.current !== seq) return;
    setProbes(nextProbes);
    setIsRefreshing(false);
    setHasLoaded(true);
  };

  const runInitialProbe = useEffectEvent((hasTargets: boolean) =>
    fetchProbesForTargets(hasTargets ? connectedEnvironments : []),
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- coordinator status is fetched over HTTP per connected environment when connectivity changes
  useEffect(() => {
    let cancelled = false;
    const seq = ++refreshSeqRef.current;
    void runInitialProbe(connectedKey.length > 0).then((nextProbes) => {
      if (cancelled || refreshSeqRef.current !== seq) return;
      setProbes(nextProbes);
      setHasLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, [connectedKey]);

  if (environments.length === 0) return null;

  const activeCoordinator = findActiveCoordinator(connectedEnvironments, probes);
  const activeCoordinatorEntry = activeCoordinator?.environment ?? null;
  const activeCoordinatorState = activeCoordinator?.state ?? null;
  const activeCoordinatorUrl = activeCoordinatorEntry
    ? selectShareableCoordinatorUrlForEnvironment(activeCoordinatorEntry)
    : null;

  const otherEnvironments = activeCoordinatorEntry
    ? environments.filter(
        (environment) => environment.environmentId !== activeCoordinatorEntry.environmentId,
      )
    : [];
  const otherConnectedEnvironments = otherEnvironments.filter(
    (environment) => environment.connection.phase === "connected",
  );
  const knownEnvironmentIds = new Set(environments.map((environment) => environment.environmentId));
  const orphanMembers =
    activeCoordinatorState?.members.filter(
      (member) => !knownEnvironmentIds.has(member.environmentId),
    ) ?? [];

  const memberEntries =
    activeCoordinatorEntry && activeCoordinatorState
      ? otherEnvironments.map((environment) => ({
          environment,
          status: resolveCoordinatorMemberStatus({
            coordinatorEnvironmentId: activeCoordinatorEntry.environmentId,
            coordinatorMembers: activeCoordinatorState.members,
            memberEnvironmentId: environment.environmentId,
            memberConnected: environment.connection.phase === "connected",
            memberProbe: probes[environment.environmentId],
          }),
        }))
      : [];

  const connectableMembers = selectConnectableCoordinatorMembers(memberEntries);

  const showMemberSection =
    activeCoordinatorEntry !== null &&
    activeCoordinatorState !== null &&
    (otherConnectedEnvironments.length > 0 ||
      activeCoordinatorState.members.length > 0 ||
      orphanMembers.length > 0);

  const isAnyBusy = isUpdatingRole || isUpdatingRelay || isConnectingAll || busyMemberIds.size > 0;

  const memberStatusLabel = (kind: CoordinatorMemberStatus["kind"]): string => {
    switch (kind) {
      case "connected":
        return gt({ context: "coordinator member connection status" })`Connected`;
      case "not-connected":
        return gt({ context: "coordinator member connection status" })`Not connected`;
      case "offline":
        return gt({ context: "coordinator member connection status" })`Offline`;
      case "unreachable":
        return gt({ context: "coordinator member connection status" })`Unreachable`;
      case "unauthorized":
        return gt({ context: "coordinator member connection status" })`Unauthorized`;
      case "unsupported":
        return gt({ context: "coordinator member connection status" })`Unsupported`;
      case "loading":
        return gt`Checking…`;
    }
  };

  const handleSelectCoordinator = async (nextValue: string) => {
    const currentId = activeCoordinatorEntry?.environmentId ?? COORDINATOR_NONE;
    if (nextValue === currentId) return;
    setIsUpdatingRole(true);
    setActionError(null);

    if (nextValue === COORDINATOR_NONE) {
      if (activeCoordinatorEntry !== null) {
        const result = await setRole({
          environmentId: activeCoordinatorEntry.environmentId,
          input: { enabled: false },
        });
        if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
          const message = coordinatorFailureMessage(
            squashAtomCommandFailure(result),
            gt`Failed to disable Coordinator mode.`,
          );
          setActionError(message);
          toastManager.add(
            stackedThreadToast({
              type: "error",
              title: gt`Could not update Coordinator`,
              description: message,
            }),
          );
        } else if (result._tag === "Success" && result.value.kind === "unsupported") {
          setActionError(
            gt`${{ environment: activeCoordinatorEntry.label }} does not support Coordinator mode. Update its server first.`,
          );
        } else if (result._tag === "Success" && result.value.kind === "disconnected") {
          setActionError(
            gt`${{ environment: activeCoordinatorEntry.label }} disconnected before Coordinator mode could be updated.`,
          );
        }
      }
      await probeConnectedEnvironments(connectedEnvironments);
      setIsUpdatingRole(false);
      return;
    }

    const nextEnvironment = connectedEnvironments.find(
      (environment) => environment.environmentId === nextValue,
    );
    if (nextEnvironment === undefined) {
      setIsUpdatingRole(false);
      return;
    }

    const enableResult = await setRole({
      environmentId: nextEnvironment.environmentId,
      input: { enabled: true },
    });
    if (enableResult._tag === "Failure" && !isAtomCommandInterrupted(enableResult)) {
      const message = coordinatorFailureMessage(
        squashAtomCommandFailure(enableResult),
        gt`Failed to enable Coordinator mode.`,
      );
      setActionError(message);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Could not set Coordinator`,
          description: message,
        }),
      );
      setIsUpdatingRole(false);
      return;
    }
    if (enableResult._tag === "Success" && enableResult.value.kind !== "ok") {
      const message =
        enableResult.value.kind === "unsupported"
          ? gt`${{ environment: nextEnvironment.label }} does not support Coordinator mode. Update its server first.`
          : gt`${{ environment: nextEnvironment.label }} disconnected before Coordinator mode could be enabled.`;
      setActionError(message);
      setIsUpdatingRole(false);
      return;
    }

    if (
      activeCoordinatorEntry !== null &&
      activeCoordinatorEntry.environmentId !== nextEnvironment.environmentId
    ) {
      await setRole({
        environmentId: activeCoordinatorEntry.environmentId,
        input: { enabled: false },
      });
    }

    await probeConnectedEnvironments(connectedEnvironments);
    setIsUpdatingRole(false);
  };

  const connectSingleMember = async (
    coordinator: EnvironmentPresentation,
    coordinatorUrl: string,
    member: EnvironmentPresentation,
  ): Promise<string | null> => {
    const invited = await inviteMember({
      environmentId: coordinator.environmentId,
      input: {
        memberEnvironmentId: member.environmentId,
        memberLabel: member.label,
      },
    });
    if (invited._tag === "Failure") {
      if (isAtomCommandInterrupted(invited)) return null;
      return coordinatorFailureMessage(
        squashAtomCommandFailure(invited),
        gt`Could not invite ${{ member: member.label }} on ${{ coordinator: coordinator.label }}.`,
      );
    }
    if (invited.value.kind !== "ok") {
      return invited.value.kind === "unsupported"
        ? gt`${{ coordinator: coordinator.label }} does not support Coordinator mode.`
        : gt`${{ coordinator: coordinator.label }} disconnected during invitation.`;
    }

    const upstreamResult = await setUpstream({
      environmentId: member.environmentId,
      input: {
        coordinatorEnvironmentId: coordinator.environmentId,
        coordinatorLabel: coordinator.label,
        coordinatorUrl,
        memberToken: invited.value.memberToken,
      },
    });
    if (upstreamResult._tag === "Failure") {
      await revokeMember({
        environmentId: coordinator.environmentId,
        input: member.environmentId,
      });
      if (isAtomCommandInterrupted(upstreamResult)) return null;
      return coordinatorFailureMessage(
        squashAtomCommandFailure(upstreamResult),
        gt`Could not configure ${{ member: member.label }} to connect to ${{ coordinator: coordinator.label }}.`,
      );
    }
    if (upstreamResult.value.kind !== "ok") {
      await revokeMember({
        environmentId: coordinator.environmentId,
        input: member.environmentId,
      });
      return upstreamResult.value.kind === "unsupported"
        ? gt`${{ member: member.label }} does not support Coordinator mode. Update its server first.`
        : gt`${{ member: member.label }} disconnected before it could be linked.`;
    }
    if (!upstreamResult.value.result.ok) {
      return (
        upstreamResult.value.result.error ??
        gt`${{ member: member.label }} could not reach ${{ coordinator: coordinator.label }} at ${{ url: coordinatorUrl }}.`
      );
    }
    return null;
  };

  const handleConnectMember = async (member: EnvironmentPresentation) => {
    if (activeCoordinatorEntry === null) return;
    const coordinatorUrl = selectShareableCoordinatorUrlForEnvironment(activeCoordinatorEntry);
    if (coordinatorUrl === null) {
      setActionError(
        gt`${{ coordinator: activeCoordinatorEntry.label }} is only reachable over localhost. Enable Tailscale HTTPS or Network access on it so member servers can reach it over a Tailscale or LAN URL.`,
      );
      return;
    }
    setActionError(null);
    setBusyMemberIds((current) => new Set(current).add(member.environmentId));
    const error = await connectSingleMember(activeCoordinatorEntry, coordinatorUrl, member);
    await probeConnectedEnvironments(connectedEnvironments);
    setBusyMemberIds((current) => {
      const next = new Set(current);
      next.delete(member.environmentId);
      return next;
    });
    if (error !== null) {
      setActionError(error);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Could not connect ${{ member: member.label }}`,
          description: error,
        }),
      );
    }
  };

  const handleConnectAll = async () => {
    if (activeCoordinatorEntry === null || connectableMembers.length === 0) return;
    const coordinatorUrl = selectShareableCoordinatorUrlForEnvironment(activeCoordinatorEntry);
    if (coordinatorUrl === null) {
      setActionError(
        gt`${{ coordinator: activeCoordinatorEntry.label }} is only reachable over localhost. Enable Tailscale HTTPS or Network access on it so member servers can reach it over a Tailscale or LAN URL.`,
      );
      return;
    }
    setActionError(null);
    setIsConnectingAll(true);
    const targets = connectableMembers.map(({ environment }) => environment);
    setBusyMemberIds(new Set(targets.map((environment) => environment.environmentId)));
    const failures: string[] = [];
    for (const member of targets) {
      const error = await connectSingleMember(activeCoordinatorEntry, coordinatorUrl, member);
      if (error !== null) failures.push(error);
    }
    await probeConnectedEnvironments(connectedEnvironments);
    setBusyMemberIds(new Set());
    setIsConnectingAll(false);
    if (failures.length > 0) {
      const summary = failures.join(" ");
      setActionError(summary);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Some member servers could not connect`,
          description: summary,
        }),
      );
    }
  };

  const handleDisconnectMember = async (
    memberEnvironmentId: EnvironmentId,
    memberLabel: string,
    memberConnected: boolean,
  ) => {
    if (activeCoordinatorEntry === null) return;
    setActionError(null);
    setBusyMemberIds((current) => new Set(current).add(memberEnvironmentId));

    if (memberConnected) {
      await clearUpstream({
        environmentId: memberEnvironmentId,
        input: undefined,
      });
    }
    const revokeResult = await revokeMember({
      environmentId: activeCoordinatorEntry.environmentId,
      input: memberEnvironmentId,
    });
    await probeConnectedEnvironments(connectedEnvironments);
    setBusyMemberIds((current) => {
      const next = new Set(current);
      next.delete(memberEnvironmentId);
      return next;
    });
    if (revokeResult._tag === "Failure" && !isAtomCommandInterrupted(revokeResult)) {
      const message = coordinatorFailureMessage(
        squashAtomCommandFailure(revokeResult),
        gt`Failed to disconnect ${{ member: memberLabel }}.`,
      );
      setActionError(message);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Could not disconnect ${{ member: memberLabel }}`,
          description: message,
        }),
      );
    }
  };

  const handleConnectPushRelay = async () => {
    if (activeCoordinatorEntry === null) return;
    const parsed = parsePushRelaySetupLink(relayLinkInput);
    if (parsed === null) {
      setRelayError(gt`Paste a valid push relay setup link including its token.`);
      return;
    }
    setIsUpdatingRelay(true);
    setRelayError(null);
    const result = await setApnsRelay({
      environmentId: activeCoordinatorEntry.environmentId,
      input: { url: parsed.url, token: parsed.token },
    });
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        const message = coordinatorFailureMessage(
          squashAtomCommandFailure(result),
          gt`Failed to connect push relay.`,
        );
        setRelayError(message);
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: gt`Could not connect push relay`,
            description: message,
          }),
        );
      }
      setIsUpdatingRelay(false);
      return;
    }
    if (result.value.kind !== "ok") {
      const message =
        result.value.kind === "unsupported"
          ? gt`${{ environment: activeCoordinatorEntry.label }} needs a server update to use a push relay.`
          : gt`${{ environment: activeCoordinatorEntry.label }} disconnected before the push relay could be saved.`;
      setRelayError(message);
      setIsUpdatingRelay(false);
      return;
    }
    if (!result.value.result.ok) {
      const message = result.value.result.error ?? gt`The push relay rejected this setup link.`;
      setRelayError(message);
      setIsUpdatingRelay(false);
      return;
    }
    const nextState = result.value.result.state;
    setRelayLinkInput("");
    setProbes((current) => ({
      ...current,
      [activeCoordinatorEntry.environmentId]: { kind: "ok", state: nextState },
    }));
    toastManager.add({
      type: "success",
      title: gt`Push relay connected`,
      description: gt`${{ environment: activeCoordinatorEntry.label }} is now using ${{ url: parsed.url }} for iOS notifications.`,
    });
    setIsUpdatingRelay(false);
  };

  const handleDisconnectPushRelay = async () => {
    if (activeCoordinatorEntry === null) return;
    setIsUpdatingRelay(true);
    setRelayError(null);
    const result = await clearApnsRelay({
      environmentId: activeCoordinatorEntry.environmentId,
      input: undefined,
    });
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        const message = coordinatorFailureMessage(
          squashAtomCommandFailure(result),
          gt`Failed to disconnect push relay.`,
        );
        setRelayError(message);
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: gt`Could not disconnect push relay`,
            description: message,
          }),
        );
      }
      setIsUpdatingRelay(false);
      return;
    }
    if (result.value.kind === "ok") {
      const nextState = result.value.state;
      setProbes((current) => ({
        ...current,
        [activeCoordinatorEntry.environmentId]: { kind: "ok", state: nextState },
      }));
    }
    setIsUpdatingRelay(false);
  };

  const selectedValue = activeCoordinatorEntry?.environmentId ?? COORDINATOR_NONE;
  const selectedLabel =
    activeCoordinatorEntry?.label ?? gt({ context: "no coordinator selected" })`None`;
  const { id, title } = searchableSetting("coordinator");

  return (
    <SettingsSection
      id={id}
      title={title}
      headerAction={
        <Button
          size="xs"
          variant="outline"
          disabled={isRefreshing || isAnyBusy || connectedEnvironments.length === 0}
          onClick={() =>
            void probeConnectedEnvironments(connectedEnvironments, { clearError: true })
          }
        >
          {isRefreshing ? <Spinner /> : <RefreshCwIcon className="size-3" />}
          {isRefreshing
            ? gt`Refreshing…`
            : gt({ context: "verb, reload coordinator status" })`Refresh`}
        </Button>
      }
    >
      <SettingsRow
        title={gt`Coordinator server`}
        description={
          <T>
            Aggregate agent activity on one Tailscale server for iOS push notifications, Live
            Activities from one APNs key, and a merged widget snapshot without Cloudflare tunnels.
          </T>
        }
        status={
          <div className="space-y-1.5">
            {connectedEnvironments.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                <T>Connect an environment to configure Coordinator mode.</T>
              </p>
            ) : !hasLoaded ? (
              <p role="status" className="text-xs text-muted-foreground">
                <T>Checking Coordinator status…</T>
              </p>
            ) : activeCoordinatorState !== null ? (
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                {activeCoordinatorState.apnsMode === "relay" ||
                activeCoordinatorState.apnsRelay != null ? (
                  <Badge variant="success" size="sm">
                    <T>Push relay</T>
                  </Badge>
                ) : activeCoordinatorState.apnsConfigured ? (
                  <Badge variant="success" size="sm">
                    <T>APNs configured</T>
                  </Badge>
                ) : (
                  <span className="inline-flex flex-wrap items-center gap-1.5">
                    <Badge variant="warning" size="sm">
                      <T>APNs not configured</T>
                    </Badge>
                    <span className="text-xs text-muted-foreground">
                      <T>
                        Connect a push relay below or set <code>T3CODE_APNS_*</code> env vars on
                        this server.
                      </T>
                    </span>
                  </span>
                )}
                <span className="text-xs text-muted-foreground">
                  {gt`${plural(
                    { count: activeCoordinatorState.registeredDeviceCount },
                    {
                      one: part`${{ count: activeCoordinatorState.registeredDeviceCount }} iOS device`,
                      other: part`${{ count: activeCoordinatorState.registeredDeviceCount }} iOS devices`,
                    },
                  )}`}{" "}
                  ·{" "}
                  {gt`${plural(
                    { count: activeCoordinatorState.members.length },
                    {
                      one: part`${{ count: activeCoordinatorState.members.length }} member`,
                      other: part`${{ count: activeCoordinatorState.members.length }} members`,
                    },
                  )}`}
                  {activeCoordinatorUrl !== null ? ` · ${activeCoordinatorUrl}` : ""}
                </span>
              </div>
            ) : null}
            {actionError !== null ? (
              <p role="alert" className="text-xs text-destructive">
                {actionError}
              </p>
            ) : null}
          </div>
        }
        control={
          <Select
            value={selectedValue}
            disabled={isAnyBusy || connectedEnvironments.length === 0 || !hasLoaded}
            onValueChange={(next) => {
              if (typeof next !== "string") return;
              void handleSelectCoordinator(next);
            }}
          >
            <SelectTrigger size="sm" className="w-full sm:w-56" aria-label={gt`Coordinator server`}>
              <SelectValue>{selectedLabel}</SelectValue>
            </SelectTrigger>
            <SelectPopup align="end" alignItemWithTrigger={false}>
              <SelectItem hideIndicator value={COORDINATOR_NONE}>
                {gt({ context: "no coordinator selected" })`None`}
              </SelectItem>
              {connectedEnvironments.map((environment) => {
                const probe = probes[environment.environmentId];
                const unsupported = probe?.kind === "unsupported";
                return (
                  <SelectItem
                    hideIndicator
                    key={environment.environmentId}
                    value={environment.environmentId}
                    disabled={unsupported}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <EnvironmentMachineIcon
                        aria-hidden
                        kind={resolveEnvironmentMachineKind(environment.serverConfig)}
                        className="size-3.5 shrink-0"
                      />
                      <span className="min-w-0 truncate">{environment.label}</span>
                      {unsupported ? (
                        <span className="shrink-0 text-xs text-muted-foreground">
                          <T>Unsupported</T>
                        </span>
                      ) : null}
                    </span>
                  </SelectItem>
                );
              })}
            </SelectPopup>
          </Select>
        }
      />
      {activeCoordinatorEntry !== null && activeCoordinatorState !== null ? (
        <SettingsRow
          title={gt`Push notification relay`}
          description={
            <T>
              Send iOS push notifications and Live Activities through a shared relay so this server
              does not need Apple APNs keys.
            </T>
          }
          status={
            <div className="space-y-1">
              {activeCoordinatorState.apnsRelay ? (
                <p className="text-xs text-muted-foreground">
                  {activeCoordinatorState.apnsRelay.source === "env"
                    ? gt`Configured via environment: ${{ url: activeCoordinatorState.apnsRelay.url }}`
                    : gt`Connected to ${{ url: activeCoordinatorState.apnsRelay.url }}`}
                </p>
              ) : activeCoordinatorState.apnsConfigured ? (
                <p className="text-xs text-muted-foreground">
                  <T>Using local APNs credentials configured on this server.</T>
                </p>
              ) : null}
              {relayError !== null ? (
                <p role="alert" className="text-xs text-destructive">
                  {relayError}
                </p>
              ) : null}
            </div>
          }
          control={
            activeCoordinatorState.apnsRelay?.source === "stored" ? (
              <Button
                size="xs"
                variant="destructive-outline"
                disabled={isAnyBusy}
                onClick={() => void handleDisconnectPushRelay()}
              >
                {isUpdatingRelay
                  ? gt`Disconnecting…`
                  : gt({ context: "verb, disconnect push notification relay" })`Disconnect`}
              </Button>
            ) : activeCoordinatorState.apnsRelay?.source === "env" ? (
              <Badge variant="outline" size="sm">
                <T>Environment</T>
              </Badge>
            ) : (
              <form
                className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-center"
                onSubmit={(event) => {
                  event.preventDefault();
                  void handleConnectPushRelay();
                }}
              >
                <Input
                  size="sm"
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  aria-label={gt`Push relay setup link`}
                  placeholder={gt`Paste setup link`}
                  className="w-full sm:w-64"
                  disabled={isAnyBusy}
                  value={relayLinkInput}
                  onChange={(event) => {
                    setRelayLinkInput(event.target.value);
                    if (relayError !== null) setRelayError(null);
                  }}
                />
                <Button
                  size="xs"
                  variant="outline"
                  type="submit"
                  disabled={isAnyBusy || relayLinkInput.trim().length === 0}
                >
                  {isUpdatingRelay
                    ? gt`Connecting…`
                    : gt({ context: "verb, connect push notification relay" })`Connect`}
                </Button>
              </form>
            )
          }
        />
      ) : null}
      {showMemberSection ? (
        <>
          <div className="flex items-center justify-between gap-2 px-3 py-2 sm:px-4">
            <h3 className="text-xs font-medium text-muted-foreground">
              <T>Member servers</T>
            </h3>
            {connectableMembers.length > 1 ? (
              <Button
                size="xs"
                variant="default"
                disabled={isAnyBusy}
                onClick={() => void handleConnectAll()}
              >
                {isConnectingAll ? (
                  <>
                    <Spinner />
                    <T>Connecting…</T>
                  </>
                ) : (
                  gt`Connect all`
                )}
              </Button>
            ) : null}
          </div>
          {memberEntries.map(({ environment, status }) => {
            const isRowBusy = busyMemberIds.has(environment.environmentId);
            const canConnect = status.kind === "not-connected" || status.kind === "unauthorized";
            return (
              <EnvironmentRow
                key={environment.environmentId}
                kind={resolveEnvironmentMachineKind(environment.serverConfig)}
                label={environment.label}
                subtitle={<EnvironmentTransportLabel environment={environment} />}
                dimmed={status.kind === "offline"}
                below={
                  status.detail ? (
                    <p className="mt-0.5 text-xs text-destructive">{status.detail}</p>
                  ) : null
                }
              >
                <Badge size="sm" variant={memberStatusBadgeVariant(status.kind)}>
                  {memberStatusLabel(status.kind)}
                </Badge>
                {status.isLinked ? (
                  <>
                    {status.kind === "unauthorized" ? (
                      <Button
                        size="xs"
                        variant="outline"
                        disabled={isRowBusy || isUpdatingRole || isConnectingAll}
                        onClick={() => void handleConnectMember(environment)}
                      >
                        {isRowBusy
                          ? gt`Connecting…`
                          : gt({
                              context: "verb, reconnect a member server to the coordinator",
                            })`Reconnect`}
                      </Button>
                    ) : null}
                    <Button
                      size="xs"
                      variant="destructive-outline"
                      disabled={isRowBusy || isUpdatingRole || isConnectingAll}
                      onClick={() =>
                        void handleDisconnectMember(
                          environment.environmentId,
                          environment.label,
                          environment.connection.phase === "connected",
                        )
                      }
                    >
                      {isRowBusy
                        ? gt`Disconnecting…`
                        : gt({
                            context: "verb, disconnect a member server from the coordinator",
                          })`Disconnect`}
                    </Button>
                  </>
                ) : (
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={!canConnect || isRowBusy || isUpdatingRole || isConnectingAll}
                    onClick={() => void handleConnectMember(environment)}
                  >
                    {isRowBusy
                      ? gt`Connecting…`
                      : gt({
                          context: "verb, connect a member server to the coordinator",
                        })`Connect`}
                  </Button>
                )}
              </EnvironmentRow>
            );
          })}
          {orphanMembers.map((member) => {
            const isRowBusy = busyMemberIds.has(member.environmentId);
            return (
              <EnvironmentRow
                key={member.environmentId}
                kind="server"
                label={member.label}
                subtitle={gt`Not saved on this device`}
                dimmed
              >
                <Badge size="sm" variant="outline">
                  {gt({ context: "coordinator member connection status" })`Offline`}
                </Badge>
                <Button
                  size="xs"
                  variant="destructive-outline"
                  disabled={isRowBusy || isUpdatingRole || isConnectingAll}
                  onClick={() =>
                    void handleDisconnectMember(member.environmentId, member.label, false)
                  }
                >
                  {isRowBusy
                    ? gt`Disconnecting…`
                    : gt({
                        context: "verb, disconnect a member server from the coordinator",
                      })`Disconnect`}
                </Button>
              </EnvironmentRow>
            );
          })}
        </>
      ) : null}
    </SettingsSection>
  );
}
