import {
  BearerConnectionCredential,
  BearerConnectionProfile,
  BearerConnectionTarget,
  DpopConnectionCredential,
  RelayConnectionTarget,
} from "@t3tools/client-runtime/connection";
import type { ConnectionCatalogDocument } from "@t3tools/client-runtime/platform";
import {
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  ThreadId,
  type EnvironmentWidgetSnapshot,
} from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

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
vi.mock("expo-secure-store", () => ({
  getItemAsync: vi.fn(),
  setItemAsync: vi.fn(),
  deleteItemAsync: vi.fn(),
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

import {
  buildWidgetUpdatesFromSnapshots,
  extractDirectWidgetRefreshTargets,
} from "./backgroundWidgetRefresh";

const envTailscale = EnvironmentId.make("env-ts");
const envDisabled = EnvironmentId.make("env-disabled");
const envRelayOnly = EnvironmentId.make("env-relay");

describe("backgroundWidgetRefresh", () => {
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
});
