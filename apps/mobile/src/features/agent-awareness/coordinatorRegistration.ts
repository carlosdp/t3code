import {
  isAtomCommandInterrupted,
  settleAsyncResult,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  CoordinatorApsEnvironment,
  CoordinatorDeviceRegistrationRequest,
  CoordinatorPushPreferences,
  CoordinatorWidgetSnapshot,
} from "@t3tools/contracts/environmentHttp";
import { aggregateAgentAwarenessStates } from "@t3tools/shared/agentAwareness";
import Constants from "expo-constants";
import * as Notifications from "expo-notifications";
import type { LiveActivity } from "expo-widgets";
import { getMessages, msg } from "gt-react-native";
import { Platform } from "react-native";

import { runtime } from "../../lib/runtime";
import {
  loadAgentAwarenessDeviceId,
  loadOrCreateAgentAwarenessDeviceId,
  loadPreferences,
  type Preferences,
} from "../../persistence/imperative";
import { appAtomRegistry } from "../../state/atom-registry";
import type { AgentActivityProps } from "../../widgets/AgentActivity";
import {
  coordinatorWidgetSourceAtom,
  setCoordinatorWidgetSnapshot,
} from "../../widgets/agentActivityCoordinatorState";
import { agentActivityText } from "../../widgets/agentActivityWidgetTimeline";
import { hasCloudPublicConfig } from "../cloud/publicConfig";
import {
  dismissEndedAgentLiveActivities,
  getAgentLiveActivities,
  startAgentLiveActivity,
} from "./agentLiveActivity";
import { supportsAgentAwarenessPush } from "./capabilities";
import {
  fetchCoordinatorWidgetSnapshotCommand,
  registerCoordinatorDeviceCommand,
  registerCoordinatorLiveActivityCommand,
  unregisterCoordinatorDeviceCommand,
} from "./coordinatorClient";
import { resolveApsEnvironment } from "./registrationPayload";

export { coordinatorWidgetSourceAtom };

export type CoordinatorRegistrationStatus =
  | "idle"
  | "no-coordinator"
  | "syncing"
  | "registered"
  | "server-unconfigured"
  | "unsupported"
  | "unregistered"
  | "failed";

export interface CoordinatorRegistrationSnapshot {
  readonly status: CoordinatorRegistrationStatus;
  readonly coordinatorEnvironmentId: EnvironmentId | null;
  readonly apnsConfigured: boolean;
  readonly liveActivityActive: boolean;
}

const DEFAULT_SNAPSHOT: CoordinatorRegistrationSnapshot = Object.freeze({
  status: "idle",
  coordinatorEnvironmentId: null,
  apnsConfigured: false,
  liveActivityActive: false,
});

const LIVE_ACTIVITY_STALE_AFTER_MS = 10 * 60_000;
const ACTIVITY_TOKEN_REREGISTER_INTERVAL_MS = 60_000;
const FALLBACK_IOS_BUNDLE_ID = "com.t3tools.wade";

let currentSnapshot: CoordinatorRegistrationSnapshot = DEFAULT_SNAPSHOT;
const statusListeners = new Set<() => void>();

let lastNativePushToken: string | null = null;
let nativePushTokenRotations = 0;
let lastSyncedSignature: string | null = null;
let lastRegisteredCoordinatorId: EnvironmentId | null = null;
const registeredActivityTokens = new Map<string, number>();
const observedActivityIds = new Set<string>();
let activeLiveActivityContext: {
  readonly coordinatorEnvironmentId: EnvironmentId;
  readonly deviceId: string;
  readonly bundleId: string;
  readonly apsEnvironment: CoordinatorApsEnvironment;
} | null = null;

let syncChain: Promise<void> = Promise.resolve();

function updateSnapshot(next: CoordinatorRegistrationSnapshot): void {
  if (
    currentSnapshot.status === next.status &&
    currentSnapshot.coordinatorEnvironmentId === next.coordinatorEnvironmentId &&
    currentSnapshot.apnsConfigured === next.apnsConfigured &&
    currentSnapshot.liveActivityActive === next.liveActivityActive
  ) {
    return;
  }
  currentSnapshot = Object.freeze(next);
  for (const listener of statusListeners) {
    listener();
  }
}

export function getCoordinatorRegistrationSnapshot(): CoordinatorRegistrationSnapshot {
  return currentSnapshot;
}

export function subscribeCoordinatorRegistrationStatus(listener: () => void): () => void {
  statusListeners.add(listener);
  return () => {
    statusListeners.delete(listener);
  };
}

export function canUseCoordinatorIosPush(): boolean {
  return Platform.OS === "ios" && supportsAgentAwarenessPush() && !hasCloudPublicConfig();
}

export function resolveCoordinatorPushPreferences(
  preferences: Preferences,
): CoordinatorPushPreferences {
  return {
    notificationsEnabled: preferences.coordinatorPushEnabled === true,
    liveActivitiesEnabled: preferences.coordinatorLiveActivitiesEnabled === true,
    notifyOnApproval: preferences.coordinatorNotifyOnApproval !== false,
    notifyOnInput: preferences.coordinatorNotifyOnInput !== false,
    notifyOnCompletion: preferences.coordinatorNotifyOnCompletion === true,
    notifyOnFailure: preferences.coordinatorNotifyOnFailure !== false,
  };
}

function logCoordinatorError(context: string, error: unknown): void {
  if (typeof __DEV__ === "undefined" || !__DEV__) return;
  console.warn(`[coordinator-registration] ${context}`, error);
}

function liveActivityStaleDate(): Date {
  return new Date(Date.now() + LIVE_ACTIVITY_STALE_AFTER_MS);
}

function dismissEndedLocalLiveActivities(): void {
  try {
    dismissEndedAgentLiveActivities();
  } catch (error) {
    logCoordinatorError("ended live activity cleanup failed", error);
  }
}

function endLocalLiveActivities(): void {
  if (Platform.OS !== "ios") return;
  dismissEndedLocalLiveActivities();
  try {
    for (const activity of getAgentLiveActivities()) {
      activity.end("immediate").catch((error: unknown) => {
        logCoordinatorError("live activity end failed", error);
      });
    }
  } catch (error) {
    logCoordinatorError("live activity lookup failed", error);
  }
}

function resolveBundleId(): string {
  return Constants.expoConfig?.ios?.bundleIdentifier?.trim() || FALLBACK_IOS_BUNDLE_ID;
}

function resolveDeviceLabel(): string {
  return Constants.deviceName?.trim() || "iOS device";
}

function registrationSignature(
  coordinatorEnvironmentId: EnvironmentId,
  payload: CoordinatorDeviceRegistrationRequest,
): string {
  return [
    coordinatorEnvironmentId,
    payload.deviceId,
    payload.label,
    payload.bundleId,
    payload.apsEnvironment,
    payload.pushToken ?? "",
    payload.preferences.notificationsEnabled,
    payload.preferences.liveActivitiesEnabled,
    payload.preferences.notifyOnApproval,
    payload.preferences.notifyOnInput,
    payload.preferences.notifyOnCompletion,
    payload.preferences.notifyOnFailure,
  ].join("|");
}

async function resolveIosPushToken(input: {
  readonly alertsAllowed: boolean;
  readonly observedPushToken?: string;
}): Promise<string | null> {
  if (input.observedPushToken && input.observedPushToken.trim().length > 0) {
    lastNativePushToken = input.observedPushToken.trim();
    nativePushTokenRotations++;
    return input.alertsAllowed ? lastNativePushToken : null;
  }
  if (!input.alertsAllowed) {
    return null;
  }
  const rotationsBeforeLookup = nativePushTokenRotations;
  try {
    const token = await Notifications.getDevicePushTokenAsync();
    const lookedUp =
      token?.type === "ios" && typeof token.data === "string" && token.data.trim().length > 0
        ? token.data.trim()
        : null;
    if (lookedUp && rotationsBeforeLookup === nativePushTokenRotations) {
      lastNativePushToken = lookedUp;
    }
  } catch (error) {
    logCoordinatorError("device push token lookup failed", error);
  }
  return lastNativePushToken;
}

export async function refreshCoordinatorWidgetSnapshot(
  coordinatorEnvironmentId: EnvironmentId,
): Promise<CoordinatorWidgetSnapshot | null> {
  const result = await settleAsyncResult(() =>
    runtime.runPromiseExit(
      fetchCoordinatorWidgetSnapshotCommand.run(appAtomRegistry, {
        environmentId: coordinatorEnvironmentId,
        input: undefined,
      }),
    ),
  );
  if (result._tag === "Success" && result.value.kind === "ok") {
    setCoordinatorWidgetSnapshot(result.value.snapshot);
    return result.value.snapshot;
  }
  return null;
}

async function sendLiveActivityTokenToCoordinator(input: {
  readonly coordinatorEnvironmentId: EnvironmentId;
  readonly deviceId: string;
  readonly bundleId: string;
  readonly apsEnvironment: CoordinatorApsEnvironment;
  readonly activityPushToken: string | null;
  readonly force?: boolean;
}): Promise<boolean> {
  const trimmedToken = input.activityPushToken?.trim() || null;
  if (trimmedToken !== null) {
    const cacheKey = `${input.coordinatorEnvironmentId}|${trimmedToken}`;
    const acceptedAt = registeredActivityTokens.get(cacheKey);
    if (
      !input.force &&
      acceptedAt !== undefined &&
      Date.now() - acceptedAt < ACTIVITY_TOKEN_REREGISTER_INTERVAL_MS
    ) {
      return true;
    }
  }

  const result = await settleAsyncResult(() =>
    runtime.runPromiseExit(
      registerCoordinatorLiveActivityCommand.run(appAtomRegistry, {
        environmentId: input.coordinatorEnvironmentId,
        input: {
          deviceId: input.deviceId,
          activityPushToken: trimmedToken,
          bundleId: input.bundleId,
          apsEnvironment: input.apsEnvironment,
        },
      }),
    ),
  );
  if (result._tag === "Success" && result.value.kind === "registered") {
    if (trimmedToken !== null) {
      registeredActivityTokens.set(`${input.coordinatorEnvironmentId}|${trimmedToken}`, Date.now());
    } else {
      registeredActivityTokens.clear();
    }
    return true;
  }
  if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
    logCoordinatorError(
      "live activity token registration failed",
      squashAtomCommandFailure(result),
    );
  }
  return false;
}

function observeActivityPushTokens(activity: LiveActivity<AgentActivityProps>): void {
  const activityId = activity.getId();
  if (observedActivityIds.has(activityId)) return;
  observedActivityIds.add(activityId);
  activity.addPushTokenListener((event) => {
    const context = activeLiveActivityContext;
    if (!context || !event.pushToken?.trim()) return;
    void sendLiveActivityTokenToCoordinator({
      coordinatorEnvironmentId: context.coordinatorEnvironmentId,
      deviceId: context.deviceId,
      bundleId: context.bundleId,
      apsEnvironment: context.apsEnvironment,
      activityPushToken: event.pushToken.trim(),
    });
  });
}

async function syncCoordinatorLiveActivity(input: {
  readonly coordinatorEnvironmentId: EnvironmentId;
  readonly deviceId: string;
  readonly bundleId: string;
  readonly apsEnvironment: CoordinatorApsEnvironment;
  readonly force: boolean;
  readonly primeIfEmpty: boolean;
}): Promise<boolean> {
  activeLiveActivityContext = {
    coordinatorEnvironmentId: input.coordinatorEnvironmentId,
    deviceId: input.deviceId,
    bundleId: input.bundleId,
    apsEnvironment: input.apsEnvironment,
  };

  dismissEndedLocalLiveActivities();
  let activities: ReadonlyArray<LiveActivity<AgentActivityProps>> = [];
  try {
    activities = getAgentLiveActivities();
  } catch (error) {
    logCoordinatorError("active live activity lookup failed", error);
  }

  if (activities.length > 1) {
    for (const extra of activities.slice(1)) {
      extra.end("immediate").catch((error: unknown) => {
        logCoordinatorError("duplicate live activity cleanup failed", error);
      });
    }
    activities = activities.slice(0, 1);
  }

  const m = await getMessages();
  const snapshot = await refreshCoordinatorWidgetSnapshot(input.coordinatorEnvironmentId);
  const nowMs = Date.now();
  const aggregate = snapshot ? aggregateAgentAwarenessStates(snapshot.activities, nowMs) : null;

  let activity = activities[0] ?? null;
  if (activity === null) {
    if (aggregate && aggregate.activeCount > 0) {
      try {
        activity = startAgentLiveActivity(
          {
            text: agentActivityText(
              Math.max(aggregate.activeCount, aggregate.activities.length),
              m,
            ),
            title: aggregate.title,
            subtitle: aggregate.subtitle,
            activeCount: aggregate.activeCount,
            updatedAt: aggregate.updatedAt,
            activities: aggregate.activities,
          },
          liveActivityStaleDate(),
        );
      } catch (error) {
        logCoordinatorError("live activity start failed", error);
      }
    } else if (input.primeIfEmpty) {
      try {
        activity = startAgentLiveActivity(
          {
            text: agentActivityText(0, m),
            title: "Wade",
            subtitle: m(msg("No active agents")),
            activeCount: 0,
            updatedAt: new Date(nowMs).toISOString(),
            activities: [],
          },
          liveActivityStaleDate(),
        );
      } catch (error) {
        logCoordinatorError("live activity prime failed", error);
      }
    }
  }

  if (activity === null) {
    return false;
  }

  observeActivityPushTokens(activity);
  try {
    const token = await activity.getPushToken();
    if (token && token.trim().length > 0) {
      await sendLiveActivityTokenToCoordinator({
        coordinatorEnvironmentId: input.coordinatorEnvironmentId,
        deviceId: input.deviceId,
        bundleId: input.bundleId,
        apsEnvironment: input.apsEnvironment,
        activityPushToken: token.trim(),
        force: input.force,
      });
    }
  } catch (error) {
    logCoordinatorError("live activity getPushToken failed", error);
  }
  return true;
}

export interface SyncCoordinatorRegistrationInput {
  readonly coordinatorEnvironmentId: EnvironmentId | null;
  readonly preferencesOverride?: Partial<Preferences>;
  readonly observedPushToken?: string;
  readonly force?: boolean;
  readonly primeLiveActivity?: boolean;
}

async function performCoordinatorSync(input: SyncCoordinatorRegistrationInput): Promise<void> {
  if (!canUseCoordinatorIosPush()) {
    return;
  }

  const { coordinatorEnvironmentId } = input;
  if (coordinatorEnvironmentId === null) {
    const previousCoordinatorId = lastRegisteredCoordinatorId;
    lastSyncedSignature = null;
    lastRegisteredCoordinatorId = null;
    activeLiveActivityContext = null;
    registeredActivityTokens.clear();
    endLocalLiveActivities();
    setCoordinatorWidgetSnapshot(null);

    if (previousCoordinatorId !== null) {
      try {
        const previousDeviceId = await loadAgentAwarenessDeviceId();
        if (previousDeviceId) {
          await settleAsyncResult(() =>
            runtime.runPromiseExit(
              unregisterCoordinatorDeviceCommand.run(appAtomRegistry, {
                environmentId: previousCoordinatorId,
                input: previousDeviceId,
              }),
            ),
          );
        }
      } catch (error) {
        logCoordinatorError("previous device id lookup failed", error);
      }
    }

    updateSnapshot({
      status: "no-coordinator",
      coordinatorEnvironmentId: null,
      apnsConfigured: false,
      liveActivityActive: false,
    });
    return;
  }

  let deviceId: string;
  let storedPreferences: Preferences;
  try {
    [deviceId, storedPreferences] = await Promise.all([
      loadOrCreateAgentAwarenessDeviceId(),
      loadPreferences(),
    ]);
  } catch (error) {
    logCoordinatorError("device id or preferences load failed", error);
    updateSnapshot({
      status: "failed",
      coordinatorEnvironmentId,
      apnsConfigured: false,
      liveActivityActive: currentSnapshot.liveActivityActive,
    });
    return;
  }
  const preferences: Preferences = { ...storedPreferences, ...input.preferencesOverride };
  const resolvedPrefs = resolveCoordinatorPushPreferences(preferences);

  if (
    lastRegisteredCoordinatorId !== null &&
    lastRegisteredCoordinatorId !== coordinatorEnvironmentId
  ) {
    const previousId = lastRegisteredCoordinatorId;
    lastSyncedSignature = null;
    registeredActivityTokens.clear();
    await settleAsyncResult(() =>
      runtime.runPromiseExit(
        unregisterCoordinatorDeviceCommand.run(appAtomRegistry, {
          environmentId: previousId,
          input: deviceId,
        }),
      ),
    );
  }

  if (!resolvedPrefs.notificationsEnabled && !resolvedPrefs.liveActivitiesEnabled) {
    activeLiveActivityContext = null;
    endLocalLiveActivities();
    registeredActivityTokens.clear();
    lastSyncedSignature = null;

    const unregisterResult = await settleAsyncResult(() =>
      runtime.runPromiseExit(
        unregisterCoordinatorDeviceCommand.run(appAtomRegistry, {
          environmentId: coordinatorEnvironmentId,
          input: deviceId,
        }),
      ),
    );
    if (unregisterResult._tag === "Failure") {
      if (!isAtomCommandInterrupted(unregisterResult)) {
        logCoordinatorError(
          "device unregistration failed",
          squashAtomCommandFailure(unregisterResult),
        );
      }
      updateSnapshot({
        status: "failed",
        coordinatorEnvironmentId,
        apnsConfigured: false,
        liveActivityActive: false,
      });
      return;
    }
    if (unregisterResult.value.kind === "disconnected") {
      if (currentSnapshot.coordinatorEnvironmentId !== coordinatorEnvironmentId) {
        updateSnapshot({
          status: "idle",
          coordinatorEnvironmentId,
          apnsConfigured: false,
          liveActivityActive: false,
        });
      }
      return;
    }
    if (unregisterResult.value.kind === "unsupported") {
      updateSnapshot({
        status: "unsupported",
        coordinatorEnvironmentId,
        apnsConfigured: false,
        liveActivityActive: false,
      });
      return;
    }
    lastRegisteredCoordinatorId = null;
    updateSnapshot({
      status: "unregistered",
      coordinatorEnvironmentId,
      apnsConfigured: currentSnapshot.apnsConfigured,
      liveActivityActive: false,
    });
    return;
  }

  let permissionsGranted = false;
  try {
    const permissions = await Notifications.getPermissionsAsync();
    permissionsGranted = permissions.granted;
  } catch (error) {
    logCoordinatorError("notification permissions lookup failed", error);
  }

  const alertsAllowed = resolvedPrefs.notificationsEnabled && permissionsGranted;
  const pushToken = await resolveIosPushToken({
    alertsAllowed,
    ...(input.observedPushToken ? { observedPushToken: input.observedPushToken } : {}),
  });

  const bundleId = resolveBundleId();
  const apsEnvironment = resolveApsEnvironment(Constants.expoConfig?.extra?.appVariant);
  const payload: CoordinatorDeviceRegistrationRequest = {
    deviceId,
    label: resolveDeviceLabel(),
    platform: "ios",
    bundleId,
    apsEnvironment,
    pushToken,
    preferences: {
      ...resolvedPrefs,
      notificationsEnabled: alertsAllowed,
    },
  };

  const signature = registrationSignature(coordinatorEnvironmentId, payload);
  let apnsConfigured = currentSnapshot.apnsConfigured;
  const needsDeviceSync =
    input.force === true ||
    signature !== lastSyncedSignature ||
    currentSnapshot.coordinatorEnvironmentId !== coordinatorEnvironmentId ||
    (currentSnapshot.status !== "registered" && currentSnapshot.status !== "server-unconfigured");

  if (needsDeviceSync) {
    if (
      currentSnapshot.coordinatorEnvironmentId !== coordinatorEnvironmentId ||
      currentSnapshot.status !== "registered"
    ) {
      updateSnapshot({
        status: "syncing",
        coordinatorEnvironmentId,
        apnsConfigured:
          currentSnapshot.coordinatorEnvironmentId === coordinatorEnvironmentId
            ? currentSnapshot.apnsConfigured
            : false,
        liveActivityActive:
          currentSnapshot.coordinatorEnvironmentId === coordinatorEnvironmentId
            ? currentSnapshot.liveActivityActive
            : false,
      });
    }

    const result = await settleAsyncResult(() =>
      runtime.runPromiseExit(
        registerCoordinatorDeviceCommand.run(appAtomRegistry, {
          environmentId: coordinatorEnvironmentId,
          input: payload,
        }),
      ),
    );
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        logCoordinatorError("device registration failed", squashAtomCommandFailure(result));
      }
      updateSnapshot({
        status: "failed",
        coordinatorEnvironmentId,
        apnsConfigured: false,
        liveActivityActive: currentSnapshot.liveActivityActive,
      });
      return;
    }

    if (result.value.kind === "disconnected") {
      if (currentSnapshot.coordinatorEnvironmentId !== coordinatorEnvironmentId) {
        updateSnapshot({
          status: "idle",
          coordinatorEnvironmentId,
          apnsConfigured: false,
          liveActivityActive: false,
        });
      }
      return;
    }
    if (result.value.kind === "unsupported") {
      updateSnapshot({
        status: "unsupported",
        coordinatorEnvironmentId,
        apnsConfigured: false,
        liveActivityActive: false,
      });
      return;
    }

    lastSyncedSignature = signature;
    lastRegisteredCoordinatorId = coordinatorEnvironmentId;
    apnsConfigured = result.value.configured;
  }

  let liveActivityActive = false;
  if (resolvedPrefs.liveActivitiesEnabled && apnsConfigured) {
    liveActivityActive = await syncCoordinatorLiveActivity({
      coordinatorEnvironmentId,
      deviceId,
      bundleId,
      apsEnvironment,
      force: Boolean(input.force),
      primeIfEmpty: Boolean(input.primeLiveActivity),
    });
  } else {
    activeLiveActivityContext = null;
    endLocalLiveActivities();
    if (
      !resolvedPrefs.liveActivitiesEnabled &&
      (currentSnapshot.liveActivityActive || registeredActivityTokens.size > 0 || input.force)
    ) {
      await sendLiveActivityTokenToCoordinator({
        coordinatorEnvironmentId,
        deviceId,
        bundleId,
        apsEnvironment,
        activityPushToken: null,
        force: true,
      });
    }
  }

  updateSnapshot({
    status: apnsConfigured ? "registered" : "server-unconfigured",
    coordinatorEnvironmentId,
    apnsConfigured,
    liveActivityActive,
  });
}

export function syncCoordinatorRegistration(
  input: SyncCoordinatorRegistrationInput,
): Promise<void> {
  const next = syncChain.then(() => performCoordinatorSync(input));
  syncChain = next.catch(() => {});
  return next;
}

export function __resetCoordinatorRegistrationForTest(): void {
  currentSnapshot = DEFAULT_SNAPSHOT;
  statusListeners.clear();
  lastNativePushToken = null;
  nativePushTokenRotations = 0;
  lastSyncedSignature = null;
  lastRegisteredCoordinatorId = null;
  registeredActivityTokens.clear();
  observedActivityIds.clear();
  activeLiveActivityContext = null;
  syncChain = Promise.resolve();
  setCoordinatorWidgetSnapshot(null);
}
