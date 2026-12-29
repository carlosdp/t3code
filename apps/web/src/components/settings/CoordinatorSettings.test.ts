import {
  BearerConnectionProfile,
  BearerConnectionTarget,
  PrimaryConnectionTarget,
  RelayConnectionTarget,
  type ConnectionCatalogEntry,
} from "@t3tools/client-runtime/connection";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { CoordinatorStateResponse } from "@t3tools/contracts/environmentHttp";
import * as Option from "effect/Option";
import { describe, expect, it } from "vite-plus/test";

import {
  clearCoordinatorApnsRelayCommand,
  clearCoordinatorUpstreamCommand,
  extractCoordinatorCandidateRoutes,
  fetchCoordinatorStateCommand,
  inviteCoordinatorMemberCommand,
  revokeCoordinatorMemberCommand,
  selectShareableCoordinatorUrlForEnvironment,
  setCoordinatorApnsRelayCommand,
  setCoordinatorRoleCommand,
  setCoordinatorUpstreamCommand,
} from "~/state/coordinator";
import {
  findActiveCoordinator,
  resolveCoordinatorMemberStatus,
  selectConnectableCoordinatorMembers,
  type CoordinatorEnvironmentProbe,
} from "./CoordinatorSettings";

const macId = EnvironmentId.make("env-mac");
const linuxId = EnvironmentId.make("env-linux");
const gpuId = EnvironmentId.make("env-gpu");
const legacyId = EnvironmentId.make("env-legacy");

function makePrimaryEntry(httpBaseUrl = "http://127.0.0.1:3773"): ConnectionCatalogEntry {
  return {
    target: new PrimaryConnectionTarget({
      environmentId: macId,
      label: "Mac Studio",
      httpBaseUrl,
      wsBaseUrl: httpBaseUrl.replace(/^http/, "ws"),
    }),
    profile: Option.none(),
    enabled: true,
  };
}

function makeBearerRoute(input: {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly connectionId: string;
  readonly httpBaseUrl: string;
  readonly network?: "tailscale";
  readonly learned?: true;
}) {
  return {
    target: new BearerConnectionTarget({
      environmentId: input.environmentId,
      label: input.label,
      connectionId: input.connectionId,
    }),
    profile: Option.some(
      new BearerConnectionProfile({
        connectionId: input.connectionId,
        environmentId: input.environmentId,
        label: input.label,
        httpBaseUrl: input.httpBaseUrl,
        wsBaseUrl: input.httpBaseUrl.replace(/^http/, "ws"),
        ...(input.network ? { network: input.network } : {}),
        ...(input.learned ? { learned: true as const } : {}),
      }),
    ),
  };
}

function makeState(overrides: Partial<CoordinatorStateResponse> = {}): CoordinatorStateResponse {
  return {
    role: "standalone",
    apnsConfigured: false,
    members: [],
    registeredDeviceCount: 0,
    upstream: null,
    ...overrides,
  };
}

describe("web coordinator commands", () => {
  it("exports all coordinator environment commands", () => {
    for (const command of [
      fetchCoordinatorStateCommand,
      setCoordinatorRoleCommand,
      setCoordinatorApnsRelayCommand,
      clearCoordinatorApnsRelayCommand,
      inviteCoordinatorMemberCommand,
      revokeCoordinatorMemberCommand,
      setCoordinatorUpstreamCommand,
      clearCoordinatorUpstreamCommand,
    ]) {
      expect(typeof command.label).toBe("string");
      expect(typeof command.run).toBe("function");
    }
  });
});

describe("extractCoordinatorCandidateRoutes and selectShareableCoordinatorUrlForEnvironment", () => {
  it("returns null for loopback-only primary environment", () => {
    const entry = makePrimaryEntry("http://127.0.0.1:3773");
    expect(
      selectShareableCoordinatorUrlForEnvironment({
        entry,
        serverConfig: null,
      }),
    ).toBeNull();
  });

  it("uses serverConfig.directEndpoints for a loopback primary and prefers tailnet over lan", () => {
    const entry = makePrimaryEntry("http://localhost:3773");
    const serverConfig = {
      directEndpoints: [
        { kind: "lan" as const, httpBaseUrl: "http://192.168.1.25:3773/" },
        { kind: "tailnet" as const, httpBaseUrl: "https://mac-studio.tail1234.ts.net/" },
      ],
    };

    expect(extractCoordinatorCandidateRoutes(entry, serverConfig)).toHaveLength(3);
    expect(selectShareableCoordinatorUrlForEnvironment({ entry, serverConfig })).toBe(
      "https://mac-studio.tail1234.ts.net",
    );
  });

  it("skips relay routes and prefers non-learned Tailscale routes over LAN and learned routes", () => {
    const lanRoute = makeBearerRoute({
      environmentId: macId,
      label: "Mac Studio",
      connectionId: "lan",
      httpBaseUrl: "http://192.168.1.25:3773/",
    });
    const tsRoute = makeBearerRoute({
      environmentId: macId,
      label: "Mac Studio",
      connectionId: "ts",
      httpBaseUrl: "https://mac-studio.tail1234.ts.net/",
    });
    const entry: ConnectionCatalogEntry = {
      target: new RelayConnectionTarget({ environmentId: macId, label: "Mac Studio" }),
      profile: Option.none(),
      alternateRoutes: [lanRoute, tsRoute],
      enabled: true,
    };

    expect(extractCoordinatorCandidateRoutes(entry, null)).toEqual([
      { httpBaseUrl: "http://192.168.1.25:3773/", network: "lan", learned: false },
      { httpBaseUrl: "https://mac-studio.tail1234.ts.net/", network: "tailscale", learned: false },
    ]);
    expect(selectShareableCoordinatorUrlForEnvironment({ entry, serverConfig: null })).toBe(
      "https://mac-studio.tail1234.ts.net",
    );
  });
});

describe("CoordinatorSettings helpers", () => {
  it("finds the active coordinator among connected environments", () => {
    const envs = [{ environmentId: linuxId }, { environmentId: macId }];
    const coordinatorState = makeState({
      role: "coordinator",
      apnsConfigured: true,
      registeredDeviceCount: 2,
    });
    const probes: Readonly<Record<string, CoordinatorEnvironmentProbe>> = {
      [linuxId]: { kind: "ok", state: makeState({ role: "standalone" }) },
      [macId]: { kind: "ok", state: coordinatorState },
    };

    expect(findActiveCoordinator(envs, probes)).toEqual({
      environment: { environmentId: macId },
      state: coordinatorState,
    });
    expect(
      findActiveCoordinator(envs, {
        [linuxId]: { kind: "ok", state: makeState({ role: "standalone" }) },
        [macId]: { kind: "unsupported" },
      }),
    ).toBeNull();
  });

  it("resolves every member status variant accurately", () => {
    const memberSummary = [
      {
        environmentId: linuxId,
        label: "Linux",
        addedAt: "2026-01-01T00:00:00.000Z",
        lastSeenAt: null,
        activeThreadCount: 1,
      },
    ];

    expect(
      resolveCoordinatorMemberStatus({
        coordinatorEnvironmentId: macId,
        coordinatorMembers: memberSummary,
        memberEnvironmentId: linuxId,
        memberConnected: true,
        memberProbe: {
          kind: "ok",
          state: makeState({
            role: "member",
            upstream: {
              coordinatorEnvironmentId: macId,
              coordinatorLabel: "Mac Studio",
              coordinatorUrl: "https://mac-studio.tail1234.ts.net",
              status: "connected",
              lastSyncedAt: "2026-01-01T00:00:00.000Z",
              lastError: null,
            },
          }),
        },
      }),
    ).toEqual({ kind: "connected", isLinked: true, detail: null });

    expect(
      resolveCoordinatorMemberStatus({
        coordinatorEnvironmentId: macId,
        coordinatorMembers: [],
        memberEnvironmentId: gpuId,
        memberConnected: true,
        memberProbe: { kind: "ok", state: makeState({ role: "standalone" }) },
      }),
    ).toEqual({ kind: "not-connected", isLinked: false, detail: null });

    expect(
      resolveCoordinatorMemberStatus({
        coordinatorEnvironmentId: macId,
        coordinatorMembers: memberSummary,
        memberEnvironmentId: linuxId,
        memberConnected: false,
        memberProbe: undefined,
      }),
    ).toEqual({ kind: "offline", isLinked: true, detail: null });

    expect(
      resolveCoordinatorMemberStatus({
        coordinatorEnvironmentId: macId,
        coordinatorMembers: [],
        memberEnvironmentId: legacyId,
        memberConnected: true,
        memberProbe: { kind: "unsupported" },
      }),
    ).toEqual({ kind: "unsupported", isLinked: false, detail: null });

    expect(
      resolveCoordinatorMemberStatus({
        coordinatorEnvironmentId: macId,
        coordinatorMembers: memberSummary,
        memberEnvironmentId: linuxId,
        memberConnected: true,
        memberProbe: {
          kind: "ok",
          state: makeState({
            role: "member",
            upstream: {
              coordinatorEnvironmentId: macId,
              coordinatorLabel: "Mac Studio",
              coordinatorUrl: "https://mac-studio.tail1234.ts.net",
              status: "unreachable",
              lastSyncedAt: null,
              lastError: "Dial timeout",
            },
          }),
        },
      }),
    ).toEqual({ kind: "unreachable", isLinked: true, detail: "Dial timeout" });

    expect(
      resolveCoordinatorMemberStatus({
        coordinatorEnvironmentId: macId,
        coordinatorMembers: memberSummary,
        memberEnvironmentId: linuxId,
        memberConnected: true,
        memberProbe: {
          kind: "ok",
          state: makeState({
            role: "member",
            upstream: {
              coordinatorEnvironmentId: macId,
              coordinatorLabel: "Mac Studio",
              coordinatorUrl: "https://mac-studio.tail1234.ts.net",
              status: "unauthorized",
              lastSyncedAt: null,
              lastError: "Token revoked",
            },
          }),
        },
      }),
    ).toEqual({ kind: "unauthorized", isLinked: true, detail: "Token revoked" });

    expect(
      resolveCoordinatorMemberStatus({
        coordinatorEnvironmentId: macId,
        coordinatorMembers: [],
        memberEnvironmentId: gpuId,
        memberConnected: true,
        memberProbe: { kind: "error", message: "HTTP 500" },
      }),
    ).toEqual({ kind: "unreachable", isLinked: false, detail: "HTTP 500" });

    expect(
      resolveCoordinatorMemberStatus({
        coordinatorEnvironmentId: macId,
        coordinatorMembers: [],
        memberEnvironmentId: gpuId,
        memberConnected: true,
        memberProbe: undefined,
      }),
    ).toEqual({ kind: "loading", isLinked: false, detail: null });
  });

  it("selects only connectable members for Connect all", () => {
    const entries = [
      { environment: "a", status: { kind: "connected", isLinked: true, detail: null } as const },
      {
        environment: "b",
        status: { kind: "not-connected", isLinked: false, detail: null } as const,
      },
      { environment: "c", status: { kind: "unauthorized", isLinked: true, detail: null } as const },
      { environment: "d", status: { kind: "offline", isLinked: false, detail: null } as const },
      { environment: "e", status: { kind: "unsupported", isLinked: false, detail: null } as const },
    ];
    expect(selectConnectableCoordinatorMembers(entries).map((entry) => entry.environment)).toEqual([
      "b",
      "c",
    ]);
  });
});
