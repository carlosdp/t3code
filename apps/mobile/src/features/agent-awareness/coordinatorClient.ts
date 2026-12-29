import {
  clearCoordinatorApnsRelay,
  clearCoordinatorUpstream,
  fetchCoordinatorSpaceText,
  fetchCoordinatorState,
  fetchCoordinatorWidgetSnapshot,
  inviteCoordinatorMember,
  registerCoordinatorDevice,
  registerCoordinatorLiveActivity,
  revokeCoordinatorMember,
  setCoordinatorApnsRelay,
  setCoordinatorRole,
  setCoordinatorUpstream,
  unregisterCoordinatorDevice,
} from "@t3tools/client-runtime/state/coordinator";
import { createEnvironmentCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  CoordinatorDeviceRegistrationRequest,
  CoordinatorInviteMemberRequest,
  CoordinatorLiveActivityRegistrationRequest,
  CoordinatorSetApnsRelayRequest,
  CoordinatorSetRoleRequest,
  CoordinatorSetUpstreamRequest,
} from "@t3tools/contracts/environmentHttp";

import { connectionAtomRuntime } from "../../connection/runtime";

export const fetchCoordinatorStateCommand = createEnvironmentCommand(connectionAtomRuntime, {
  label: "coordinator:fetchState",
  execute: (_input: void) => fetchCoordinatorState(),
});

export const setCoordinatorRoleCommand = createEnvironmentCommand(connectionAtomRuntime, {
  label: "coordinator:setRole",
  execute: (payload: CoordinatorSetRoleRequest) => setCoordinatorRole(payload),
});

export const setCoordinatorApnsRelayCommand = createEnvironmentCommand(connectionAtomRuntime, {
  label: "coordinator:setApnsRelay",
  execute: (payload: CoordinatorSetApnsRelayRequest) => setCoordinatorApnsRelay(payload),
});

export const clearCoordinatorApnsRelayCommand = createEnvironmentCommand(connectionAtomRuntime, {
  label: "coordinator:clearApnsRelay",
  execute: (_input: void) => clearCoordinatorApnsRelay(),
});

export const inviteCoordinatorMemberCommand = createEnvironmentCommand(connectionAtomRuntime, {
  label: "coordinator:inviteMember",
  execute: (payload: CoordinatorInviteMemberRequest) => inviteCoordinatorMember(payload),
});

export const revokeCoordinatorMemberCommand = createEnvironmentCommand(connectionAtomRuntime, {
  label: "coordinator:revokeMember",
  execute: (memberEnvironmentId: EnvironmentId) => revokeCoordinatorMember(memberEnvironmentId),
});

export const setCoordinatorUpstreamCommand = createEnvironmentCommand(connectionAtomRuntime, {
  label: "coordinator:setUpstream",
  execute: (payload: CoordinatorSetUpstreamRequest) => setCoordinatorUpstream(payload),
});

export const clearCoordinatorUpstreamCommand = createEnvironmentCommand(connectionAtomRuntime, {
  label: "coordinator:clearUpstream",
  execute: (_input: void) => clearCoordinatorUpstream(),
});

export const registerCoordinatorDeviceCommand = createEnvironmentCommand(connectionAtomRuntime, {
  label: "coordinator:registerDevice",
  execute: (payload: CoordinatorDeviceRegistrationRequest) => registerCoordinatorDevice(payload),
});

export const unregisterCoordinatorDeviceCommand = createEnvironmentCommand(connectionAtomRuntime, {
  label: "coordinator:unregisterDevice",
  execute: (deviceId: string) => unregisterCoordinatorDevice(deviceId),
});

export const registerCoordinatorLiveActivityCommand = createEnvironmentCommand(
  connectionAtomRuntime,
  {
    label: "coordinator:registerLiveActivity",
    execute: (payload: CoordinatorLiveActivityRegistrationRequest) =>
      registerCoordinatorLiveActivity(payload),
  },
);

export const fetchCoordinatorWidgetSnapshotCommand = createEnvironmentCommand(
  connectionAtomRuntime,
  {
    label: "coordinator:fetchWidgetSnapshot",
    execute: (options?: { readonly refreshLimits?: boolean }) =>
      fetchCoordinatorWidgetSnapshot(options),
  },
);

export const fetchCoordinatorSpaceTextCommand = createEnvironmentCommand(connectionAtomRuntime, {
  label: "coordinator:spaceText",
  execute: (input: Parameters<typeof fetchCoordinatorSpaceText>[0]) =>
    fetchCoordinatorSpaceText(input),
});
