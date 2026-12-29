import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  CoordinatorDeviceRegistrationRequest,
  CoordinatorLiveActivityRegistrationRequest,
  CoordinatorWidgetSnapshot,
} from "@t3tools/contracts/environmentHttp";
import * as Exit from "effect/Exit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { Preferences } from "../../persistence/mobile-preferences";

const mockState = vi.hoisted(() => ({
  deviceId: "device-ios-1",
  storedPreferences: {} as Preferences,
  hasCloudConfig: false,
  iosPersonalTeamBuild: false,
  permissionsGranted: true,
  devicePushToken: "apns-token-initial" as string | null,
  registerDeviceResult: { kind: "registered", configured: true } as
    | { readonly kind: "registered"; readonly configured: boolean }
    | { readonly kind: "disconnected" }
    | { readonly kind: "unsupported" },
  unregisterDeviceResult: { kind: "unregistered" } as
    | { readonly kind: "unregistered" }
    | { readonly kind: "disconnected" }
    | { readonly kind: "unsupported" },
  registerLiveActivityResult: { kind: "registered", configured: true } as
    | { readonly kind: "registered"; readonly configured: boolean }
    | { readonly kind: "disconnected" }
    | { readonly kind: "unsupported" },
  widgetSnapshotResult: { kind: "disconnected" } as
    | { readonly kind: "ok"; readonly snapshot: CoordinatorWidgetSnapshot }
    | { readonly kind: "disconnected" }
    | { readonly kind: "unsupported" },
  liveActivities: [] as Array<{
    getId: () => string;
    getPushToken: () => Promise<string | null>;
    addPushTokenListener: (cb: (event: { pushToken: string }) => void) => { remove: () => void };
    end: (policy?: string) => Promise<void>;
    emitPushToken?: (token: string) => void;
  }>,
  startedActivityToken: "la-token-1" as string | null,
}));

const commandSpies = vi.hoisted(() => ({
  registerDevice: vi.fn(),
  unregisterDevice: vi.fn(),
  registerLiveActivity: vi.fn(),
  fetchWidgetSnapshot: vi.fn(),
}));

const liveActivitySpies = vi.hoisted(() => ({
  dismissEnded: vi.fn(),
  getActivities: vi.fn(() => mockState.liveActivities),
  startActivity: vi.fn((_props: unknown, _staleDate?: Date) => {
    const listeners: Array<(event: { pushToken: string }) => void> = [];
    const activity = {
      getId: () => "la-1",
      getPushToken: vi.fn(async () => mockState.startedActivityToken),
      addPushTokenListener: vi.fn((cb: (event: { pushToken: string }) => void) => {
        listeners.push(cb);
        return { remove: vi.fn() };
      }),
      end: vi.fn(async () => {}),
      emitPushToken: (token: string) => {
        for (const listener of listeners) listener({ pushToken: token });
      },
    };
    mockState.liveActivities.push(activity);
    return activity;
  }),
}));

const widgetSnapshotSpy = vi.hoisted(() => vi.fn());

vi.mock("expo", () => ({
  requireOptionalNativeModule: () => null,
}));

vi.mock("react-native", () => ({
  Platform: { OS: "ios", Version: "18.0" },
}));

vi.mock("expo-constants", () => ({
  default: {
    deviceName: "Carlos iPhone",
    expoConfig: {
      ios: { bundleIdentifier: "com.t3tools.wade" },
      extra: {
        get iosPersonalTeamBuild() {
          return mockState.iosPersonalTeamBuild;
        },
        appVariant: "production",
      },
    },
  },
}));

vi.mock("expo-notifications", () => ({
  getPermissionsAsync: vi.fn(async () => ({ granted: mockState.permissionsGranted })),
  getDevicePushTokenAsync: vi.fn(async () =>
    mockState.devicePushToken ? { type: "ios", data: mockState.devicePushToken } : null,
  ),
}));

vi.mock("../cloud/publicConfig", () => ({
  hasCloudPublicConfig: () => mockState.hasCloudConfig,
}));

vi.mock("./agentLiveActivity", () => ({
  dismissEndedAgentLiveActivities: liveActivitySpies.dismissEnded,
  getAgentLiveActivities: liveActivitySpies.getActivities,
  startAgentLiveActivity: liveActivitySpies.startActivity,
}));

vi.mock("../../widgets/agentActivityCoordinatorState", () => ({
  coordinatorWidgetSourceAtom: {},
  setCoordinatorWidgetSnapshot: widgetSnapshotSpy,
}));

vi.mock("expo-secure-store", () => ({
  getItemAsync: vi.fn(async () => null),
  setItemAsync: vi.fn(async () => {}),
  deleteItemAsync: vi.fn(async () => {}),
}));

vi.mock("./coordinatorClient", () => ({
  registerCoordinatorDeviceCommand: {
    run: (
      _registry: unknown,
      target: {
        readonly environmentId: EnvironmentId;
        readonly input: CoordinatorDeviceRegistrationRequest;
      },
    ) => {
      commandSpies.registerDevice(target);
      return mockState.registerDeviceResult;
    },
  },
  unregisterCoordinatorDeviceCommand: {
    run: (
      _registry: unknown,
      target: { readonly environmentId: EnvironmentId; readonly input: string },
    ) => {
      commandSpies.unregisterDevice(target);
      return mockState.unregisterDeviceResult;
    },
  },
  registerCoordinatorLiveActivityCommand: {
    run: (
      _registry: unknown,
      target: {
        readonly environmentId: EnvironmentId;
        readonly input: CoordinatorLiveActivityRegistrationRequest;
      },
    ) => {
      commandSpies.registerLiveActivity(target);
      return mockState.registerLiveActivityResult;
    },
  },
  fetchCoordinatorWidgetSnapshotCommand: {
    run: (_registry: unknown, target: { readonly environmentId: EnvironmentId }) => {
      commandSpies.fetchWidgetSnapshot(target);
      return mockState.widgetSnapshotResult;
    },
  },
}));

vi.mock("../../persistence/imperative", () => ({
  loadOrCreateAgentAwarenessDeviceId: vi.fn(async () => mockState.deviceId),
  loadAgentAwarenessDeviceId: vi.fn(async () => mockState.deviceId),
  loadPreferences: vi.fn(async () => mockState.storedPreferences),
}));

vi.mock("../../lib/runtime", () => ({
  runtime: {
    runPromiseExit: (operation: unknown) => Promise.resolve(Exit.succeed(operation)),
  },
}));

import {
  __resetCoordinatorRegistrationForTest,
  getCoordinatorRegistrationSnapshot,
  resolveCoordinatorPushPreferences,
  subscribeCoordinatorRegistrationStatus,
  syncCoordinatorRegistration,
} from "./coordinatorRegistration";

const envCoordinator = EnvironmentId.make("env-mac-mini");
const envCoordinator2 = EnvironmentId.make("env-studio");

describe("coordinatorRegistration", () => {
  beforeEach(() => {
    __resetCoordinatorRegistrationForTest();
    mockState.deviceId = "device-ios-1";
    mockState.storedPreferences = {};
    mockState.hasCloudConfig = false;
    mockState.iosPersonalTeamBuild = false;
    mockState.permissionsGranted = true;
    mockState.devicePushToken = "apns-token-initial";
    mockState.registerDeviceResult = { kind: "registered", configured: true };
    mockState.unregisterDeviceResult = { kind: "unregistered" };
    mockState.registerLiveActivityResult = { kind: "registered", configured: true };
    mockState.widgetSnapshotResult = { kind: "disconnected" };
    mockState.liveActivities = [];
    mockState.startedActivityToken = "la-token-1";
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("resolves Coordinator push preferences with expected defaults and overrides", () => {
    expect(resolveCoordinatorPushPreferences({})).toEqual({
      notificationsEnabled: false,
      liveActivitiesEnabled: false,
      notifyOnApproval: true,
      notifyOnInput: true,
      notifyOnCompletion: false,
      notifyOnFailure: true,
    });

    expect(
      resolveCoordinatorPushPreferences({
        coordinatorPushEnabled: true,
        coordinatorLiveActivitiesEnabled: true,
        coordinatorNotifyOnApproval: false,
        coordinatorNotifyOnInput: false,
        coordinatorNotifyOnCompletion: true,
        coordinatorNotifyOnFailure: false,
      }),
    ).toEqual({
      notificationsEnabled: true,
      liveActivitiesEnabled: true,
      notifyOnApproval: false,
      notifyOnInput: false,
      notifyOnCompletion: true,
      notifyOnFailure: false,
    });
  });

  it("registers APNs device token only with the designated Coordinator and dedupes unchanged syncs", async () => {
    const listener = vi.fn();
    const unsubscribe = subscribeCoordinatorRegistrationStatus(listener);
    mockState.storedPreferences = {
      coordinatorEnvironmentId: envCoordinator,
      coordinatorPushEnabled: true,
    };

    await syncCoordinatorRegistration({ coordinatorEnvironmentId: envCoordinator });

    expect(commandSpies.registerDevice).toHaveBeenCalledTimes(1);
    expect(commandSpies.registerDevice).toHaveBeenCalledWith({
      environmentId: envCoordinator,
      input: {
        deviceId: "device-ios-1",
        label: "Carlos iPhone",
        platform: "ios",
        bundleId: "com.t3tools.wade",
        apsEnvironment: "production",
        pushToken: "apns-token-initial",
        preferences: {
          notificationsEnabled: true,
          liveActivitiesEnabled: false,
          notifyOnApproval: true,
          notifyOnInput: true,
          notifyOnCompletion: false,
          notifyOnFailure: true,
        },
      },
    });
    expect(getCoordinatorRegistrationSnapshot()).toEqual({
      status: "registered",
      coordinatorEnvironmentId: envCoordinator,
      apnsConfigured: true,
      liveActivityActive: false,
    });
    expect(listener).toHaveBeenCalled();

    // Repeated sync with identical payload is deduplicated.
    await syncCoordinatorRegistration({ coordinatorEnvironmentId: envCoordinator });
    expect(commandSpies.registerDevice).toHaveBeenCalledTimes(1);

    // Push token rotation triggers a new registration.
    await syncCoordinatorRegistration({
      coordinatorEnvironmentId: envCoordinator,
      observedPushToken: "apns-token-rotated",
    });
    expect(commandSpies.registerDevice).toHaveBeenCalledTimes(2);
    expect(commandSpies.registerDevice.mock.calls[1]?.[0].input.pushToken).toBe(
      "apns-token-rotated",
    );

    unsubscribe();
  });

  it("reports server-unconfigured when Coordinator APNs is not set up", async () => {
    mockState.registerDeviceResult = { kind: "registered", configured: false };
    mockState.storedPreferences = { coordinatorPushEnabled: true };

    await syncCoordinatorRegistration({ coordinatorEnvironmentId: envCoordinator });

    expect(getCoordinatorRegistrationSnapshot()).toEqual({
      status: "server-unconfigured",
      coordinatorEnvironmentId: envCoordinator,
      apnsConfigured: false,
      liveActivityActive: false,
    });
  });

  it("starts a Live Activity when active threads exist, registers its token, and tears down when toggled off", async () => {
    const nowIso = "2026-10-18T10:00:00.000Z";
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse(nowIso));
    mockState.storedPreferences = {
      coordinatorPushEnabled: true,
      coordinatorLiveActivitiesEnabled: true,
    };
    mockState.widgetSnapshotResult = {
      kind: "ok",
      snapshot: {
        coordinatorEnvironmentId: envCoordinator,
        coordinatorLabel: "Mac Mini",
        checkedAt: nowIso,
        members: [],
        providers: [],
        activities: [
          {
            environmentId: envCoordinator,
            threadId: ThreadId.make("t-1"),
            projectTitle: "wade",
            threadTitle: "Ship Coordinator",
            phase: "running",
            headline: "Working",
            modelTitle: "gpt-5.4",
            updatedAt: nowIso,
            deepLink: `/threads/${envCoordinator}/t-1`,
          },
        ],
      },
    };

    await syncCoordinatorRegistration({ coordinatorEnvironmentId: envCoordinator });

    expect(liveActivitySpies.startActivity).toHaveBeenCalledTimes(1);
    expect(widgetSnapshotSpy).toHaveBeenCalledWith(mockState.widgetSnapshotResult.snapshot);
    expect(commandSpies.registerLiveActivity).toHaveBeenCalledWith({
      environmentId: envCoordinator,
      input: {
        deviceId: "device-ios-1",
        activityPushToken: "la-token-1",
        bundleId: "com.t3tools.wade",
        apsEnvironment: "production",
      },
    });
    expect(getCoordinatorRegistrationSnapshot()).toEqual({
      status: "registered",
      coordinatorEnvironmentId: envCoordinator,
      apnsConfigured: true,
      liveActivityActive: true,
    });

    // Live Activity token rotation forwards the new token.
    mockState.liveActivities[0]?.emitPushToken?.("la-token-rotated");
    await Promise.resolve();
    expect(commandSpies.registerLiveActivity).toHaveBeenCalledWith({
      environmentId: envCoordinator,
      input: {
        deviceId: "device-ios-1",
        activityPushToken: "la-token-rotated",
        bundleId: "com.t3tools.wade",
        apsEnvironment: "production",
      },
    });

    // Turning Live Activities OFF ends local activities and clears the token on the Coordinator.
    const startedActivity = mockState.liveActivities[0]!;
    await syncCoordinatorRegistration({
      coordinatorEnvironmentId: envCoordinator,
      preferencesOverride: {
        coordinatorPushEnabled: true,
        coordinatorLiveActivitiesEnabled: false,
      },
      force: true,
    });

    expect(startedActivity.end).toHaveBeenCalledWith("immediate");
    expect(commandSpies.registerLiveActivity).toHaveBeenLastCalledWith({
      environmentId: envCoordinator,
      input: {
        deviceId: "device-ios-1",
        activityPushToken: null,
        bundleId: "com.t3tools.wade",
        apsEnvironment: "production",
      },
    });
    expect(getCoordinatorRegistrationSnapshot().liveActivityActive).toBe(false);
  });

  it("unregisters previous Coordinator when switching or clearing Coordinator", async () => {
    mockState.storedPreferences = { coordinatorPushEnabled: true };
    await syncCoordinatorRegistration({ coordinatorEnvironmentId: envCoordinator });

    await syncCoordinatorRegistration({ coordinatorEnvironmentId: envCoordinator2 });
    expect(commandSpies.unregisterDevice).toHaveBeenCalledWith({
      environmentId: envCoordinator,
      input: "device-ios-1",
    });
    expect(commandSpies.registerDevice).toHaveBeenLastCalledWith(
      expect.objectContaining({ environmentId: envCoordinator2 }),
    );

    await syncCoordinatorRegistration({ coordinatorEnvironmentId: null });
    expect(commandSpies.unregisterDevice).toHaveBeenLastCalledWith({
      environmentId: envCoordinator2,
      input: "device-ios-1",
    });
    expect(getCoordinatorRegistrationSnapshot()).toEqual({
      status: "no-coordinator",
      coordinatorEnvironmentId: null,
      apnsConfigured: false,
      liveActivityActive: false,
    });
  });

  it("unregisters device when both push notifications and Live Activities are disabled", async () => {
    mockState.storedPreferences = {
      coordinatorPushEnabled: false,
      coordinatorLiveActivitiesEnabled: false,
    };

    await syncCoordinatorRegistration({ coordinatorEnvironmentId: envCoordinator });

    expect(commandSpies.registerDevice).not.toHaveBeenCalled();
    expect(commandSpies.unregisterDevice).toHaveBeenCalledWith({
      environmentId: envCoordinator,
      input: "device-ios-1",
    });
    expect(getCoordinatorRegistrationSnapshot().status).toBe("unregistered");
  });
});
