import {
  BearerConnectionCredential,
  BearerConnectionProfile,
  BearerConnectionTarget,
  DpopConnectionCredential,
  RelayConnectionTarget,
} from "@t3tools/client-runtime/connection";
import type { ConnectionCatalogDocument } from "@t3tools/client-runtime/platform";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  CoordinatorWidgetSnapshot,
  EnvironmentWidgetSnapshot,
} from "@t3tools/contracts/environmentHttp";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Schema from "effect/Schema";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("expo", () => ({
  requireOptionalNativeModule: () => null,
}));
vi.mock("expo-crypto", () => ({
  CryptoDigestAlgorithm: {
    MD5: "MD5",
    SHA1: "SHA-1",
    SHA256: "SHA-256",
    SHA384: "SHA-384",
    SHA512: "SHA-512",
  },
  digest: vi.fn(),
  getRandomBytes: vi.fn(),
}));
vi.mock("expo-background-task", () => ({
  BackgroundTaskResult: { Success: 1, Failed: 2 },
  BackgroundTaskStatus: { Restricted: 1, Available: 2 },
  getStatusAsync: vi.fn(),
  registerTaskAsync: vi.fn(),
  unregisterTaskAsync: vi.fn(),
}));
vi.mock("expo-task-manager", () => ({
  defineTask: vi.fn(),
  isTaskDefined: () => false,
  isTaskRegisteredAsync: vi.fn(),
}));
vi.mock("expo-linking", () => ({
  createURL: (path: string) => `wade://${path}`,
}));
const secureStoreMock = vi.hoisted(() => ({
  items: new Map<string, string>(),
}));
const publishSpies = vi.hoisted(() => ({
  agentActivity: vi.fn(async () => {}),
  subscriptionUsage: vi.fn(async () => {}),
}));

vi.mock("expo-secure-store", () => ({
  getItemAsync: vi.fn(async (key: string) => secureStoreMock.items.get(key) ?? null),
  setItemAsync: vi.fn(async (key: string, value: string) => {
    secureStoreMock.items.set(key, value);
  }),
  deleteItemAsync: vi.fn(async (key: string) => {
    secureStoreMock.items.delete(key);
  }),
}));
vi.mock("./publishAgentActivityWidget", () => ({
  publishAgentActivityWidget: publishSpies.agentActivity,
}));
vi.mock("./publishSubscriptionUsage", () => ({
  publishSubscriptionUsage: publishSpies.subscriptionUsage,
}));
vi.mock("../connection/catalog", () => ({
  environmentCatalog: { catalogValueAtom: {} },
}));
vi.mock("../lib/appState", () => ({
  isAppActive: () => true,
  subscribeAppState: () => () => {},
}));
vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  AppState: { currentState: "active", addEventListener: vi.fn(() => ({ remove: vi.fn() })) },
}));

import { ConnectionCatalogDocument as ConnectionCatalogDocumentSchema } from "@t3tools/client-runtime/platform";
import * as BackgroundTask from "expo-background-task";
import { CONNECTION_CATALOG_KEY } from "../connection/catalog-store";
import {
  COORDINATOR_ENVIRONMENT_ID_STORAGE_KEY,
  buildWidgetUpdatesFromCoordinatorSnapshot,
  buildWidgetUpdatesFromSnapshots,
  extractDirectWidgetRefreshTargets,
  runBackgroundWidgetRefresh,
} from "./backgroundWidgetRefresh";

const envTailscale = EnvironmentId.make("env-ts");
const envMember = EnvironmentId.make("env-member");
const envDisabled = EnvironmentId.make("env-disabled");
const envRelayOnly = EnvironmentId.make("env-relay");

const encodeCatalogDocument = Schema.encodeSync(
  Schema.fromJsonString(ConnectionCatalogDocumentSchema),
);

describe("backgroundWidgetRefresh", () => {
  beforeEach(() => {
    secureStoreMock.items.clear();
    publishSpies.agentActivity.mockClear();
    publishSpies.subscriptionUsage.mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });
  it("extracts enabled direct/Tailscale routes, skips disabled and T3 Connect routes, and prioritizes Tailscale", () => {
    const document: ConnectionCatalogDocument = {
      schemaVersion: 1,
      targets: [
        new BearerConnectionTarget({
          connectionId: "conn-lan-learned",
          environmentId: envTailscale,
          label: "Mac Mini",
        }),
        new BearerConnectionTarget({
          connectionId: "conn-ts",
          environmentId: envTailscale,
          label: "Mac Mini",
        }),
        new BearerConnectionTarget({
          connectionId: "conn-disabled",
          environmentId: envDisabled,
          label: "Old Box",
        }),
        new RelayConnectionTarget({
          environmentId: envRelayOnly,
          label: "Cloud",
        }),
      ],
      profiles: [
        new BearerConnectionProfile({
          connectionId: "conn-lan-learned",
          environmentId: envTailscale,
          label: "Mac Mini",
          httpBaseUrl: "http://192.168.1.20:3773",
          wsBaseUrl: "ws://192.168.1.20:3773",
          learned: true,
        }),
        new BearerConnectionProfile({
          connectionId: "conn-ts",
          environmentId: envTailscale,
          label: "Mac Mini",
          httpBaseUrl: "https://mac-mini.tail1234.ts.net",
          wsBaseUrl: "wss://mac-mini.tail1234.ts.net",
          network: "tailscale",
        }),
        new BearerConnectionProfile({
          connectionId: "conn-disabled",
          environmentId: envDisabled,
          label: "Old Box",
          httpBaseUrl: "http://100.64.0.9:3773",
          wsBaseUrl: "ws://100.64.0.9:3773",
        }),
      ],
      credentials: [
        {
          connectionId: "conn-lan-learned",
          credential: new BearerConnectionCredential({ token: "tok-lan" }),
        },
        {
          connectionId: "conn-ts",
          credential: new DpopConnectionCredential({
            accessToken: "dpop-ts",
            expiresAtEpochMs: 9_999_999_999_000,
          }),
        },
        {
          connectionId: "conn-disabled",
          credential: new BearerConnectionCredential({ token: "tok-disabled" }),
        },
      ],
      remoteDpopTokens: [],
      disabledEnvironmentIds: [envDisabled],
      pinnedEnvironmentIds: [],
    };

    const targets = extractDirectWidgetRefreshTargets(document);
    expect(targets).toHaveLength(1);
    expect(targets[0]?.environmentId).toBe(envTailscale);
    expect(targets[0]?.routes.map((route) => route.connectionId)).toEqual([
      "conn-ts",
      "conn-lan-learned",
    ]);
  });

  it("builds both Agent Activity and Subscription Usage widget payloads from server snapshots", () => {
    const checkedAt = "2026-10-18T10:00:00.000Z";
    const nowMs = Date.parse(checkedAt);
    const snapshots: EnvironmentWidgetSnapshot[] = [
      {
        environmentId: envTailscale,
        environmentLabel: "Mac Mini",
        checkedAt,
        activities: [
          {
            environmentId: envTailscale,
            threadId: ThreadId.make("t-1"),
            projectTitle: "wade",
            threadTitle: "Background widget sync",
            phase: "waiting_for_approval",
            headline: "Approval needed",
            modelTitle: "gpt-5.4",
            updatedAt: checkedAt,
            deepLink: `/threads/${envTailscale}/t-1`,
          },
        ],
        providers: [
          {
            instanceId: ProviderInstanceId.make("codex"),
            driver: ProviderDriverKind.make("codex"),
            enabled: true,
            installed: true,
            version: null,
            status: "ready",
            auth: { status: "authenticated", email: "carlos@example.com" },
            checkedAt,
            models: [],
            slashCommands: [],
            skills: [],
            usageLimits: {
              checkedAt,
              windows: [
                {
                  id: "session",
                  kind: "session",
                  label: "5 hours",
                  usedPercent: 25,
                  resetsAt: "2026-10-18T12:00:00.000Z",
                },
              ],
            },
          },
        ],
      },
    ];

    const updates = buildWidgetUpdatesFromSnapshots({
      snapshots,
      usageUrl: "wade://settings/usage?tab=limits",
      nowMs,
    });

    expect(updates.agentActivitySource).toMatchObject({
      kind: "snapshot",
      aggregate: {
        activeCount: 1,
        activities: [
          {
            threadId: "t-1",
            phase: "waiting_for_approval",
            status: "Approval",
          },
        ],
      },
    });
    expect(updates.subscriptionUsageSnapshot.url).toBe("wade://settings/usage?tab=limits");
    expect(updates.subscriptionUsageSnapshot.providers[0]).toMatchObject({
      name: "Codex",
      windows: [{ remaining: 75 }],
    });
  });

  it("uses a single Coordinator snapshot fetch when a Coordinator is configured and skips per-host fan-out", async () => {
    const checkedAt = "2026-10-18T10:00:00.000Z";
    const document: ConnectionCatalogDocument = {
      schemaVersion: 1,
      targets: [
        new BearerConnectionTarget({
          connectionId: "conn-coord",
          environmentId: envTailscale,
          label: "Mac Mini",
        }),
        new BearerConnectionTarget({
          connectionId: "conn-member",
          environmentId: envMember,
          label: "Linux Box",
        }),
      ],
      profiles: [
        new BearerConnectionProfile({
          connectionId: "conn-coord",
          environmentId: envTailscale,
          label: "Mac Mini",
          httpBaseUrl: "https://mac-mini.tail1234.ts.net",
          wsBaseUrl: "wss://mac-mini.tail1234.ts.net",
          network: "tailscale",
        }),
        new BearerConnectionProfile({
          connectionId: "conn-member",
          environmentId: envMember,
          label: "Linux Box",
          httpBaseUrl: "https://linux-box.tail1234.ts.net",
          wsBaseUrl: "wss://linux-box.tail1234.ts.net",
          network: "tailscale",
        }),
      ],
      credentials: [
        {
          connectionId: "conn-coord",
          credential: new BearerConnectionCredential({ token: "tok-coord" }),
        },
        {
          connectionId: "conn-member",
          credential: new BearerConnectionCredential({ token: "tok-member" }),
        },
      ],
      remoteDpopTokens: [],
      disabledEnvironmentIds: [],
      pinnedEnvironmentIds: [],
    };

    secureStoreMock.items.set(CONNECTION_CATALOG_KEY, encodeCatalogDocument(document));
    secureStoreMock.items.set(COORDINATOR_ENVIRONMENT_ID_STORAGE_KEY, envTailscale);

    const coordinatorSnapshot: CoordinatorWidgetSnapshot = {
      coordinatorEnvironmentId: envTailscale,
      coordinatorLabel: "Mac Mini",
      checkedAt,
      members: [{ environmentId: envMember, label: "Linux Box", lastSeenAt: checkedAt }],
      activities: [
        {
          environmentId: envMember,
          threadId: ThreadId.make("t-member"),
          projectTitle: "backend",
          threadTitle: "Migrate API",
          phase: "running",
          headline: "Working",
          modelTitle: "gpt-5.4",
          updatedAt: checkedAt,
          deepLink: `/threads/${envMember}/t-member`,
        },
      ],
      providers: [
        {
          instanceId: ProviderInstanceId.make("codex"),
          driver: ProviderDriverKind.make("codex"),
          enabled: true,
          installed: true,
          version: null,
          status: "ready",
          auth: { status: "authenticated", email: "carlos@example.com" },
          checkedAt,
          models: [],
          slashCommands: [],
          skills: [],
          usageLimits: {
            checkedAt,
            windows: [
              {
                id: "session",
                kind: "session",
                label: "5 hours",
                usedPercent: 40,
                resetsAt: "2026-10-18T12:00:00.000Z",
              },
            ],
          },
        },
      ],
    };

    const requestedUrls: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url =
        typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      requestedUrls.push(url);
      return new Response(JSON.stringify(coordinatorSnapshot), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });

    const result = await runBackgroundWidgetRefresh();

    expect(result).toBe(BackgroundTask.BackgroundTaskResult.Success);
    expect(requestedUrls).toEqual([
      "https://mac-mini.tail1234.ts.net/api/coordinator/widget/snapshot?refreshLimits=1",
    ]);
    expect(publishSpies.agentActivity).toHaveBeenCalledTimes(1);
    expect(publishSpies.subscriptionUsage).toHaveBeenCalledTimes(1);

    const directUpdates = buildWidgetUpdatesFromCoordinatorSnapshot({
      snapshot: coordinatorSnapshot,
      usageUrl: "wade://settings/usage?tab=limits",
      nowMs: Date.parse(checkedAt),
    });
    expect(directUpdates.agentActivitySource).toMatchObject({
      kind: "snapshot",
      aggregate: { activeCount: 1 },
    });
    expect(directUpdates.subscriptionUsageSnapshot.providers[0]).toMatchObject({
      name: "Codex",
      windows: [{ remaining: 60 }],
    });
  });

  it("falls back to direct per-host /api/widget/snapshot fan-out when the Coordinator returns 404", async () => {
    const checkedAt = "2026-10-18T10:00:00.000Z";
    const document: ConnectionCatalogDocument = {
      schemaVersion: 1,
      targets: [
        new BearerConnectionTarget({
          connectionId: "conn-coord",
          environmentId: envTailscale,
          label: "Mac Mini",
        }),
        new BearerConnectionTarget({
          connectionId: "conn-member",
          environmentId: envMember,
          label: "Linux Box",
        }),
      ],
      profiles: [
        new BearerConnectionProfile({
          connectionId: "conn-coord",
          environmentId: envTailscale,
          label: "Mac Mini",
          httpBaseUrl: "https://mac-mini.tail1234.ts.net",
          wsBaseUrl: "wss://mac-mini.tail1234.ts.net",
          network: "tailscale",
        }),
        new BearerConnectionProfile({
          connectionId: "conn-member",
          environmentId: envMember,
          label: "Linux Box",
          httpBaseUrl: "https://linux-box.tail1234.ts.net",
          wsBaseUrl: "wss://linux-box.tail1234.ts.net",
          network: "tailscale",
        }),
      ],
      credentials: [
        {
          connectionId: "conn-coord",
          credential: new BearerConnectionCredential({ token: "tok-coord" }),
        },
        {
          connectionId: "conn-member",
          credential: new BearerConnectionCredential({ token: "tok-member" }),
        },
      ],
      remoteDpopTokens: [],
      disabledEnvironmentIds: [],
      pinnedEnvironmentIds: [],
    };

    secureStoreMock.items.set(CONNECTION_CATALOG_KEY, encodeCatalogDocument(document));
    secureStoreMock.items.set(COORDINATOR_ENVIRONMENT_ID_STORAGE_KEY, envTailscale);

    const requestedUrls: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url =
        typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      requestedUrls.push(url);
      if (url.includes("/api/coordinator/widget/snapshot")) {
        return new Response("Not Found", { status: 404 });
      }
      const isMember = url.includes("linux-box");
      const snapshot: EnvironmentWidgetSnapshot = {
        environmentId: isMember ? envMember : envTailscale,
        environmentLabel: isMember ? "Linux Box" : "Mac Mini",
        checkedAt,
        activities: [],
        providers: [],
      };
      return new Response(JSON.stringify(snapshot), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });

    const result = await runBackgroundWidgetRefresh();

    expect(result).toBe(BackgroundTask.BackgroundTaskResult.Success);
    expect(requestedUrls).toEqual([
      "https://mac-mini.tail1234.ts.net/api/coordinator/widget/snapshot?refreshLimits=1",
      "https://mac-mini.tail1234.ts.net/api/widget/snapshot?refreshLimits=1",
      "https://linux-box.tail1234.ts.net/api/widget/snapshot?refreshLimits=1",
    ]);
    expect(publishSpies.agentActivity).toHaveBeenCalledTimes(1);
    expect(publishSpies.subscriptionUsage).toHaveBeenCalledTimes(1);
  });
});
