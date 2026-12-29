import {
  connectionRouteKind,
  connectionRoutes,
  routeHttpBaseUrl,
  type ConnectionCatalogEntry,
} from "@t3tools/client-runtime/connection";
import {
  clearCoordinatorApnsRelay,
  clearCoordinatorUpstream,
  fetchCoordinatorState,
  fetchCoordinatorSpaceText,
  inviteCoordinatorMember,
  revokeCoordinatorMember,
  selectShareableCoordinatorUrl,
  setCoordinatorApnsRelay,
  setCoordinatorRole,
  setCoordinatorUpstream,
  type CoordinatorCandidateRoute,
} from "@t3tools/client-runtime/state/coordinator";
import { createEnvironmentCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  CoordinatorInviteMemberRequest,
  CoordinatorSetApnsRelayRequest,
  CoordinatorSetRoleRequest,
  CoordinatorSetUpstreamRequest,
} from "@t3tools/contracts/environmentHttp";
import type { ServerConfig } from "@t3tools/contracts/server";
import * as Option from "effect/Option";

import { connectionAtomRuntime } from "../connection/runtime";

export const fetchCoordinatorStateCommand = createEnvironmentCommand(connectionAtomRuntime, {
  label: "coordinator:fetch-state",
  execute: (_input: undefined) => fetchCoordinatorState(),
});

export const fetchCoordinatorSpaceTextCommand = createEnvironmentCommand(connectionAtomRuntime, {
  label: "coordinator:spaceText",
  execute: (input: Parameters<typeof fetchCoordinatorSpaceText>[0]) =>
    fetchCoordinatorSpaceText(input),
});

export const setCoordinatorRoleCommand = createEnvironmentCommand(connectionAtomRuntime, {
  label: "coordinator:set-role",
  execute: (input: CoordinatorSetRoleRequest) => setCoordinatorRole(input),
});

export const setCoordinatorApnsRelayCommand = createEnvironmentCommand(connectionAtomRuntime, {
  label: "coordinator:set-apns-relay",
  execute: (input: CoordinatorSetApnsRelayRequest) => setCoordinatorApnsRelay(input),
});

export const clearCoordinatorApnsRelayCommand = createEnvironmentCommand(connectionAtomRuntime, {
  label: "coordinator:clear-apns-relay",
  execute: (_input: undefined) => clearCoordinatorApnsRelay(),
});

export const inviteCoordinatorMemberCommand = createEnvironmentCommand(connectionAtomRuntime, {
  label: "coordinator:invite-member",
  execute: (input: CoordinatorInviteMemberRequest) => inviteCoordinatorMember(input),
});

export const revokeCoordinatorMemberCommand = createEnvironmentCommand(connectionAtomRuntime, {
  label: "coordinator:revoke-member",
  execute: (memberEnvironmentId: EnvironmentId) => revokeCoordinatorMember(memberEnvironmentId),
});

export const setCoordinatorUpstreamCommand = createEnvironmentCommand(connectionAtomRuntime, {
  label: "coordinator:set-upstream",
  execute: (input: CoordinatorSetUpstreamRequest) => setCoordinatorUpstream(input),
});

export const clearCoordinatorUpstreamCommand = createEnvironmentCommand(connectionAtomRuntime, {
  label: "coordinator:clear-upstream",
  execute: (_input: undefined) => clearCoordinatorUpstream(),
});

/** Extracts direct HTTP candidate routes from a catalog entry and its server's advertised endpoints. */
export function extractCoordinatorCandidateRoutes(
  entry: ConnectionCatalogEntry,
  serverConfig?: Pick<ServerConfig, "directEndpoints"> | null,
): ReadonlyArray<CoordinatorCandidateRoute> {
  const candidates: CoordinatorCandidateRoute[] = [];
  for (const route of connectionRoutes(entry)) {
    if (route.target._tag === "RelayConnectionTarget") continue;
    const httpBaseUrl = routeHttpBaseUrl(route);
    if (httpBaseUrl === null) continue;
    const profile = Option.getOrNull(route.profile);
    const kind = connectionRouteKind(route);
    const network =
      kind === "tailnet" ||
      (profile?._tag === "BearerConnectionProfile" && profile.network === "tailscale")
        ? "tailscale"
        : kind;
    const learned = profile?._tag === "BearerConnectionProfile" && profile.learned === true;
    candidates.push({ httpBaseUrl, network, learned });
  }
  for (const endpoint of serverConfig?.directEndpoints ?? []) {
    candidates.push({
      httpBaseUrl: endpoint.httpBaseUrl,
      network: endpoint.kind === "tailnet" ? "tailscale" : endpoint.kind,
      learned: true,
    });
  }
  return candidates;
}

export function selectShareableCoordinatorUrlForEnvironment(environment: {
  readonly entry: ConnectionCatalogEntry;
  readonly serverConfig: Pick<ServerConfig, "directEndpoints"> | null | undefined;
}): string | null {
  return selectShareableCoordinatorUrl(
    extractCoordinatorCandidateRoutes(environment.entry, environment.serverConfig),
  );
}
