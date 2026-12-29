import { exchangeRemoteDpopAccessToken } from "@t3tools/client-runtime/authorization";
import {
  DpopConnectionCredential,
  DPOP_ACCESS_TOKEN_REFRESH_SKEW_MS,
  type ConnectionCredential,
} from "@t3tools/client-runtime/connection";
import {
  ConnectionCatalogDocument,
  replaceCatalogValue,
  type ConnectionCatalogDocument as ConnectionCatalogDocumentType,
} from "@t3tools/client-runtime/platform";
import { DpopProof, ManagedRelay } from "@t3tools/client-runtime/relay";
import {
  executeEnvironmentHttpRequest,
  layerRemoteHttpClient,
  makeEnvironmentHttpApiGroupClient,
  makeEnvironmentHttpApiUrlBuilder,
} from "@t3tools/client-runtime/rpc";
import { AuthAccessTokenType } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  CoordinatorWidgetSnapshot,
  EnvironmentWidgetSnapshot,
} from "@t3tools/contracts/environmentHttp";
import { aggregateAgentAwarenessStates } from "@t3tools/shared/agentAwareness";
import type { LimitPresentations } from "@t3tools/shared/usageLimits";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { requireOptionalNativeModule } from "expo";
import * as BackgroundTask from "expo-background-task";
import * as Linking from "expo-linking";
import * as SecureStore from "expo-secure-store";
import * as TaskManager from "expo-task-manager";
import { Platform } from "react-native";

import { environmentCatalog } from "../connection/catalog";
import { CONNECTION_CATALOG_KEY } from "../connection/catalog-store";
import * as Dpop from "../features/cloud/dpop";
import { mSource } from "gt-react-native";
import type { MessageResolver } from "../i18n/messages";
import { isAppActive, subscribeAppState } from "../lib/appState";
import { BACKGROUND_READABLE_KEYCHAIN_OPTIONS } from "../persistence/mobile-secure-storage";
import { appAtomRegistry } from "../state/atom-registry";
import type { AgentActivityWidgetSource } from "./agentActivityWidgetTimeline";
import {
  COORDINATOR_ENVIRONMENT_ID_STORAGE_KEY,
  loadCoordinatorEnvironmentIdForBackground,
} from "./coordinatorStorage";
import { publishAgentActivityWidget } from "./publishAgentActivityWidget";
import { publishSubscriptionUsage } from "./publishSubscriptionUsage";
import {
  buildSubscriptionUsageSnapshot,
  type SubscriptionUsageSnapshot,
} from "./subscriptionUsageSnapshot";
import type { WidgetTheme } from "./widgetTheme";

export { COORDINATOR_ENVIRONMENT_ID_STORAGE_KEY };

export const WIDGET_BACKGROUND_REFRESH_TASK = "t3code.widget-background-refresh";

const WIDGET_THEME_STORAGE_KEY = "t3code.widget-theme.v1";
const DPOP_PROOF_KEY_STORAGE_KEY = "t3code.cloud.dpop-proof-key";
const BACKGROUND_REFRESH_MINIMUM_INTERVAL_MINUTES = 15;
const PER_ROUTE_TIMEOUT_MS = 10_000;
const OVERALL_BACKGROUND_TIMEOUT_MS = 22_000;

const ConnectionCatalogDocumentJson = Schema.fromJsonString(ConnectionCatalogDocument);
const decodeCatalogDocument = Schema.decodeEffect(ConnectionCatalogDocumentJson);
const encodeCatalogDocument = Schema.encodeEffect(ConnectionCatalogDocumentJson);

export interface DirectWidgetRefreshRoute {
  readonly connectionId: string;
  readonly httpBaseUrl: string;
  readonly credential: ConnectionCredential;
  readonly isTailscale: boolean;
  readonly learned: boolean;
}

export interface DirectWidgetRefreshTarget {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly routes: ReadonlyArray<DirectWidgetRefreshRoute>;
}

function routePriority(route: DirectWidgetRefreshRoute): number {
  if (!route.learned && route.isTailscale) return 0;
  if (!route.learned) return 1;
  if (route.isTailscale) return 2;
  return 3;
}

export function extractDirectWidgetRefreshTargets(
  document: ConnectionCatalogDocumentType,
): ReadonlyArray<DirectWidgetRefreshTarget> {
  const disabled = new Set(document.disabledEnvironmentIds);
  const profileByConnectionId = new Map(
    document.profiles.map((profile) => [profile.connectionId, profile]),
  );
  const credentialByConnectionId = new Map(
    document.credentials.map((entry) => [entry.connectionId, entry.credential]),
  );

  const grouped = new Map<EnvironmentId, { label: string; routes: DirectWidgetRefreshRoute[] }>();

  for (const target of document.targets) {
    if (target._tag !== "BearerConnectionTarget" || disabled.has(target.environmentId)) {
      continue;
    }
    const profile = profileByConnectionId.get(target.connectionId);
    const credential = credentialByConnectionId.get(target.connectionId);
    if (
      profile === undefined ||
      profile._tag !== "BearerConnectionProfile" ||
      profile.authorization === "t3-connect" ||
      credential === undefined
    ) {
      continue;
    }
    const existing = grouped.get(target.environmentId);
    const route: DirectWidgetRefreshRoute = {
      connectionId: target.connectionId,
      httpBaseUrl: profile.httpBaseUrl,
      credential,
      isTailscale: profile.network === "tailscale",
      learned: profile.learned === true,
    };
    if (existing) {
      existing.routes.push(route);
    } else {
      grouped.set(target.environmentId, {
        label: target.label || profile.label,
        routes: [route],
      });
    }
  }

  return [...grouped.entries()].map(([environmentId, value]) => ({
    environmentId,
    label: value.label,
    routes: [...value.routes].sort((a, b) => routePriority(a) - routePriority(b)),
  }));
}

export function buildWidgetUpdatesFromSnapshots(input: {
  readonly snapshots: ReadonlyArray<EnvironmentWidgetSnapshot>;
  readonly theme?: WidgetTheme;
  readonly usageUrl: string;
  readonly nowMs: number;
  readonly resolve?: MessageResolver;
}): {
  readonly agentActivitySource: AgentActivityWidgetSource;
  readonly subscriptionUsageSnapshot: SubscriptionUsageSnapshot;
} {
  const resolve = input.resolve ?? mSource;
  const allActivities = input.snapshots.flatMap((snapshot) => snapshot.activities);
  const aggregate = aggregateAgentAwarenessStates(allActivities, input.nowMs);

  const presentations: LimitPresentations = new Map(
    input.snapshots.map((snapshot) => [
      snapshot.environmentId,
      {
        entry: { target: { label: snapshot.environmentLabel } },
        serverConfig: {
          providers: snapshot.providers,
          usageLimitSources: snapshot.usageLimitSources,
        },
      },
    ]),
  );

  const usage = buildSubscriptionUsageSnapshot(presentations, input.usageUrl, 6, resolve);
  return {
    agentActivitySource: { kind: "snapshot", aggregate },
    subscriptionUsageSnapshot: input.theme ? { ...usage, theme: input.theme } : usage,
  };
}

export function buildWidgetUpdatesFromCoordinatorSnapshot(input: {
  readonly snapshot: CoordinatorWidgetSnapshot;
  readonly theme?: WidgetTheme;
  readonly usageUrl: string;
  readonly nowMs: number;
  readonly resolve?: MessageResolver;
}): {
  readonly agentActivitySource: AgentActivityWidgetSource;
  readonly subscriptionUsageSnapshot: SubscriptionUsageSnapshot;
} {
  return buildWidgetUpdatesFromSnapshots({
    snapshots: [
      {
        environmentId: input.snapshot.coordinatorEnvironmentId,
        environmentLabel: input.snapshot.coordinatorLabel,
        activities: input.snapshot.activities,
        providers: input.snapshot.providers,
        ...(input.snapshot.usageLimitSources !== undefined
          ? { usageLimitSources: input.snapshot.usageLimitSources }
          : {}),
        checkedAt: input.snapshot.checkedAt,
      },
    ],
    ...(input.theme ? { theme: input.theme } : {}),
    usageUrl: input.usageUrl,
    nowMs: input.nowMs,
    ...(input.resolve ? { resolve: input.resolve } : {}),
  });
}

let lastSavedThemeJson: string | null = null;

export async function saveWidgetThemeForBackground(theme: WidgetTheme): Promise<void> {
  if (Platform.OS !== "ios") return;
  const serialized = JSON.stringify(theme);
  if (serialized === lastSavedThemeJson) return;
  lastSavedThemeJson = serialized;
  try {
    await SecureStore.setItemAsync(
      WIDGET_THEME_STORAGE_KEY,
      serialized,
      BACKGROUND_READABLE_KEYCHAIN_OPTIONS,
    );
  } catch {
    lastSavedThemeJson = null;
  }
}

async function loadWidgetThemeForBackground(): Promise<WidgetTheme | undefined> {
  try {
    const raw = await SecureStore.getItemAsync(WIDGET_THEME_STORAGE_KEY);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as WidgetTheme;
    return parsed && typeof parsed === "object" && parsed.light && parsed.dark ? parsed : undefined;
  } catch {
    return undefined;
  }
}

let keychainMigrated = false;

async function migrateKeychainItemsForBackgroundRefresh(): Promise<void> {
  if (Platform.OS !== "ios" || keychainMigrated || !BACKGROUND_READABLE_KEYCHAIN_OPTIONS) return;
  keychainMigrated = true;
  for (const key of [
    CONNECTION_CATALOG_KEY,
    DPOP_PROOF_KEY_STORAGE_KEY,
    COORDINATOR_ENVIRONMENT_ID_STORAGE_KEY,
  ]) {
    try {
      const value = await SecureStore.getItemAsync(key);
      if (value !== null) {
        await SecureStore.setItemAsync(key, value, BACKGROUND_READABLE_KEYCHAIN_OPTIONS);
      }
    } catch {
      // Best-effort: device may still be locking; retry on next launch.
      keychainMigrated = false;
    }
  }
}

function environmentOauthTokenUrl(httpBaseUrl: string): string {
  const base = httpBaseUrl.endsWith("/") ? httpBaseUrl : `${httpBaseUrl}/`;
  return new URL("oauth/token", base).toString();
}

const persistRenewedCredential = Effect.fn("backgroundWidgetRefresh.persistRenewedCredential")(
  function* (connectionId: string, credential: DpopConnectionCredential) {
    const raw = yield* Effect.tryPromise({
      try: () => SecureStore.getItemAsync(CONNECTION_CATALOG_KEY),
      catch: () => null,
    }).pipe(Effect.orElseSucceed(() => null));
    if (!raw) return;
    const decoded = yield* decodeCatalogDocument(raw).pipe(Effect.option);
    if (decoded._tag === "None") return;
    const updated: ConnectionCatalogDocumentType = {
      ...decoded.value,
      credentials: replaceCatalogValue(decoded.value.credentials, (entry) => entry.connectionId, {
        connectionId,
        credential,
      }),
    };
    const encoded = yield* encodeCatalogDocument(updated).pipe(Effect.option);
    if (encoded._tag === "None") return;
    yield* Effect.tryPromise({
      try: () =>
        SecureStore.setItemAsync(
          CONNECTION_CATALOG_KEY,
          encoded.value,
          BACKGROUND_READABLE_KEYCHAIN_OPTIONS,
        ),
      catch: () => undefined,
    }).pipe(Effect.ignore);
  },
);

const sendAuthenticatedBackgroundGet = Effect.fn(
  "backgroundWidgetRefresh.sendAuthenticatedBackgroundGet",
)(function* <A, E, R>(input: {
  readonly route: DirectWidgetRefreshRoute;
  readonly requestUrl: string;
  readonly request: (headers: {
    readonly authorization: string;
    readonly dpop?: string;
  }) => Effect.Effect<A, E, R>;
}) {
  const { route, requestUrl } = input;
  if (route.credential._tag === "BearerConnectionCredential") {
    return yield* executeEnvironmentHttpRequest(
      requestUrl,
      PER_ROUTE_TIMEOUT_MS,
      input.request({ authorization: `Bearer ${route.credential.token}` }),
    );
  }

  const signer = yield* ManagedRelay.ManagedRelayDpopSigner;
  let credential = route.credential;
  const renew = Effect.gen(function* () {
    const proof = yield* signer.createProof({
      method: "POST",
      url: environmentOauthTokenUrl(route.httpBaseUrl),
    });
    const access = yield* exchangeRemoteDpopAccessToken({
      httpBaseUrl: route.httpBaseUrl,
      credential: credential.accessToken,
      credentialType: AuthAccessTokenType,
      dpopProof: proof,
    });
    const renewed = new DpopConnectionCredential({
      accessToken: access.access_token,
      expiresAtEpochMs: (yield* Clock.currentTimeMillis) + access.expires_in * 1_000,
    });
    yield* persistRenewedCredential(route.connectionId, renewed);
    return renewed;
  });

  const now = yield* Clock.currentTimeMillis;
  if (credential.expiresAtEpochMs - DPOP_ACCESS_TOKEN_REFRESH_SKEW_MS <= now) {
    credential = yield* renew;
  }

  const sendWithDpop = Effect.fnUntraced(function* (cred: DpopConnectionCredential) {
    const dpop = yield* signer.createProof({
      method: "GET",
      url: requestUrl,
      accessToken: cred.accessToken,
    });
    return yield* executeEnvironmentHttpRequest(
      requestUrl,
      PER_ROUTE_TIMEOUT_MS,
      input.request({
        authorization: `DPoP ${cred.accessToken}`,
        dpop,
      }),
    );
  });

  const first = yield* sendWithDpop(credential).pipe(Effect.result);
  if (Result.isSuccess(first)) {
    return first.success;
  }
  if (
    first.failure._tag === "EnvironmentAuthInvalidError" &&
    first.failure.reason === "invalid_credential"
  ) {
    const renewed = yield* renew;
    return yield* sendWithDpop(renewed);
  }
  return yield* first.failure;
});

const fetchSnapshotFromRoute = Effect.fn("backgroundWidgetRefresh.fetchSnapshotFromRoute")(
  function* (route: DirectWidgetRefreshRoute) {
    const client = yield* makeEnvironmentHttpApiGroupClient(route.httpBaseUrl, "widget");
    const requestUrl = makeEnvironmentHttpApiUrlBuilder(route.httpBaseUrl).widget.snapshot({
      query: { refreshLimits: "1" },
    });
    return yield* sendAuthenticatedBackgroundGet({
      route,
      requestUrl,
      request: (headers) => client.snapshot({ headers, query: { refreshLimits: "1" } }),
    });
  },
);

const fetchCoordinatorSnapshotFromRoute = Effect.fn(
  "backgroundWidgetRefresh.fetchCoordinatorSnapshotFromRoute",
)(function* (route: DirectWidgetRefreshRoute) {
  const client = yield* makeEnvironmentHttpApiGroupClient(route.httpBaseUrl, "coordinator");
  const requestUrl = makeEnvironmentHttpApiUrlBuilder(route.httpBaseUrl).coordinator.widgetSnapshot(
    {
      query: { refreshLimits: "1" },
    },
  );
  return yield* sendAuthenticatedBackgroundGet({
    route,
    requestUrl,
    request: (headers) => client.widgetSnapshot({ headers, query: { refreshLimits: "1" } }),
  });
});

const fetchSnapshotForTarget = Effect.fn("backgroundWidgetRefresh.fetchSnapshotForTarget")(
  function* (target: DirectWidgetRefreshTarget) {
    for (const route of target.routes) {
      const result = yield* fetchSnapshotFromRoute(route).pipe(Effect.result);
      if (Result.isSuccess(result)) {
        return result.success;
      }
    }
    return null;
  },
);

const fetchCoordinatorSnapshotForTarget = Effect.fn(
  "backgroundWidgetRefresh.fetchCoordinatorSnapshotForTarget",
)(function* (target: DirectWidgetRefreshTarget) {
  for (const route of target.routes) {
    const result = yield* fetchCoordinatorSnapshotFromRoute(route).pipe(Effect.result);
    if (Result.isSuccess(result)) {
      return result.success;
    }
  }
  return null;
});

const backgroundLayer = Layer.mergeAll(
  layerRemoteHttpClient((...args) => globalThis.fetch(...args)),
  DpopProof.layerSigner({
    keyStore: "expo-secure-store",
    loadOrCreateKey: Dpop.loadOrCreateProofKey(),
  }).pipe(Layer.provide(Dpop.layer)),
);

export async function runBackgroundWidgetRefresh(): Promise<BackgroundTask.BackgroundTaskResult> {
  try {
    const rawCatalog = await SecureStore.getItemAsync(CONNECTION_CATALOG_KEY);
    if (!rawCatalog || !rawCatalog.trim()) {
      return BackgroundTask.BackgroundTaskResult.Success;
    }

    const catalog = await Effect.runPromise(
      decodeCatalogDocument(rawCatalog).pipe(Effect.orElseSucceed(() => null)),
    );
    if (!catalog) {
      return BackgroundTask.BackgroundTaskResult.Success;
    }

    const targets = extractDirectWidgetRefreshTargets(catalog);
    if (targets.length === 0) {
      return BackgroundTask.BackgroundTaskResult.Success;
    }

    const usageUrl = Linking.createURL("settings/usage", { queryParams: { tab: "limits" } });
    const coordinatorEnvironmentId = await loadCoordinatorEnvironmentIdForBackground();
    const coordinatorTarget =
      coordinatorEnvironmentId === null
        ? undefined
        : targets.find((target) => target.environmentId === coordinatorEnvironmentId);

    if (coordinatorTarget) {
      const coordinatorSnapshot = await Effect.runPromise(
        fetchCoordinatorSnapshotForTarget(coordinatorTarget).pipe(
          Effect.timeoutOption(OVERALL_BACKGROUND_TIMEOUT_MS),
          Effect.map((option) => (option._tag === "Some" ? option.value : null)),
          Effect.provide(backgroundLayer),
        ),
      );
      if (coordinatorSnapshot !== null) {
        const theme = await loadWidgetThemeForBackground();
        const { agentActivitySource, subscriptionUsageSnapshot } =
          buildWidgetUpdatesFromCoordinatorSnapshot({
            snapshot: coordinatorSnapshot,
            ...(theme ? { theme } : {}),
            usageUrl,
            nowMs: Date.now(),
          });
        await Promise.allSettled([
          publishAgentActivityWidget(agentActivitySource),
          publishSubscriptionUsage(subscriptionUsageSnapshot),
        ]);
        return BackgroundTask.BackgroundTaskResult.Success;
      }
    }

    const snapshots = await Effect.runPromise(
      Effect.forEach(targets, fetchSnapshotForTarget, { concurrency: 4 }).pipe(
        Effect.map((results) =>
          results.filter((snapshot): snapshot is EnvironmentWidgetSnapshot => snapshot !== null),
        ),
        Effect.timeoutOption(OVERALL_BACKGROUND_TIMEOUT_MS),
        Effect.map((option) => (option._tag === "Some" ? option.value : [])),
        Effect.provide(backgroundLayer),
      ),
    );

    if (snapshots.length === 0) {
      return BackgroundTask.BackgroundTaskResult.Failed;
    }

    const theme = await loadWidgetThemeForBackground();
    const { agentActivitySource, subscriptionUsageSnapshot } = buildWidgetUpdatesFromSnapshots({
      snapshots,
      ...(theme ? { theme } : {}),
      usageUrl,
      nowMs: Date.now(),
    });

    await Promise.allSettled([
      publishAgentActivityWidget(agentActivitySource),
      publishSubscriptionUsage(subscriptionUsageSnapshot),
    ]);

    return BackgroundTask.BackgroundTaskResult.Success;
  } catch (error) {
    console.warn("[widget-background-refresh] background refresh failed", error);
    return BackgroundTask.BackgroundTaskResult.Failed;
  }
}

function hasNativeBackgroundTaskModules(): boolean {
  return (
    Platform.OS === "ios" &&
    Boolean(requireOptionalNativeModule("ExpoTaskManager")) &&
    Boolean(requireOptionalNativeModule("ExpoBackgroundTask"))
  );
}

// Register the task at module load time so headless iOS BGAppRefreshTask launches can invoke it.
if (
  hasNativeBackgroundTaskModules() &&
  !TaskManager.isTaskDefined(WIDGET_BACKGROUND_REFRESH_TASK)
) {
  TaskManager.defineTask(WIDGET_BACKGROUND_REFRESH_TASK, async () => runBackgroundWidgetRefresh());
}

export function installBackgroundWidgetRefresh(): () => void {
  if (!hasNativeBackgroundTaskModules()) {
    return () => {};
  }

  let syncing = false;
  let desiredRegistered: boolean | null = null;

  const syncRegistration = () => {
    const catalog = appAtomRegistry.get(environmentCatalog.catalogValueAtom);
    if (!catalog.isReady) return;

    if (isAppActive()) {
      void migrateKeychainItemsForBackgroundRefresh();
    }

    const hasDirectEnabled = [...catalog.entries.values()].some(
      (entry) => entry.enabled && entry.target._tag === "BearerConnectionTarget",
    );
    if (desiredRegistered === hasDirectEnabled || syncing) return;
    desiredRegistered = hasDirectEnabled;
    syncing = true;

    void (async () => {
      try {
        const status = await BackgroundTask.getStatusAsync();
        if (status !== BackgroundTask.BackgroundTaskStatus.Available) {
          return;
        }
        const registered = await TaskManager.isTaskRegisteredAsync(WIDGET_BACKGROUND_REFRESH_TASK);
        if (hasDirectEnabled && !registered) {
          await BackgroundTask.registerTaskAsync(WIDGET_BACKGROUND_REFRESH_TASK, {
            minimumInterval: BACKGROUND_REFRESH_MINIMUM_INTERVAL_MINUTES,
          });
        } else if (!hasDirectEnabled && registered) {
          await BackgroundTask.unregisterTaskAsync(WIDGET_BACKGROUND_REFRESH_TASK);
        }
      } catch (error) {
        desiredRegistered = null;
        console.warn("[widget-background-refresh] registration sync failed", error);
      } finally {
        syncing = false;
      }
    })();
  };

  const unsubscribeCatalog = appAtomRegistry.subscribe(
    environmentCatalog.catalogValueAtom,
    syncRegistration,
    { immediate: true },
  );
  const unsubscribeAppState = subscribeAppState(syncRegistration);

  return () => {
    unsubscribeCatalog();
    unsubscribeAppState();
  };
}
