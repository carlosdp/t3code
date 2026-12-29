// oxlint-disable effecttsgo/node-builtin-import -- Member invite tokens use cryptographically secure random bytes.
import * as NodeCrypto from "node:crypto";

import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  CoordinatorMemberActivityRequest,
  CoordinatorMemberSyncRequest,
  type CoordinatorDeviceRegistrationRequest,
  type CoordinatorDeviceRegistrationResponse,
  type CoordinatorInviteMemberRequest,
  type CoordinatorInviteMemberResponse,
  type CoordinatorLiveActivityRegistrationRequest,
  type CoordinatorMemberSummary,
  type CoordinatorMemberUsageRequest,
  type CoordinatorOkResponse,
  type CoordinatorPushPreferences,
  type CoordinatorSetApnsRelayRequest,
  type CoordinatorSetApnsRelayResponse,
  type CoordinatorSetRoleRequest,
  type CoordinatorSetUpstreamRequest,
  type CoordinatorSetUpstreamResponse,
  type CoordinatorStateResponse,
  type CoordinatorUpstreamStatus,
  type CoordinatorWidgetSnapshot,
} from "@t3tools/contracts/environmentHttp";
import type { OrchestrationProjectShell } from "@t3tools/contracts/orchestrationProject";
import {
  isListedThreadLineage,
  type OrchestrationV2DomainEvent,
} from "@t3tools/contracts/orchestrationV2";
import type { UsageLimitSourceSnapshot } from "@t3tools/contracts/providerUsageLimits";
import {
  RelayAgentActivityAggregateState,
  type RelayAgentActivityState,
} from "@t3tools/contracts/relay";
import type { ServerProvider } from "@t3tools/contracts/server";
import {
  agentAwarenessPhasePriority,
  aggregateAgentAwarenessStates,
  projectThreadAwarenessV2,
  projectThreadsToAgentAwarenessStates,
  subagentUserWait,
  turnItemCanChangeUserWait,
  type AgentActivityAggregateRow,
  type AgentActivityAggregateState,
  type AgentAwarenessPhase,
  type AgentAwarenessState,
  type SubagentRequestAwareness,
} from "@t3tools/shared/agentAwareness";
import { makeDrainableWorker } from "@t3tools/shared/DrainableWorker";
import { turnItemUpdateCanEndBackgroundWork } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import { makeForegroundWorkTracker } from "../orchestration-v2/foregroundWork.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import type { AgentAwarenessThread } from "../orchestration-v2/ProjectionStore.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import { isSnoozed } from "../orchestration-v2/ThreadSettlementService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import { forkParked } from "../serverActivation.ts";
import * as UsageLimitSources from "../usage/UsageLimitSources.ts";
import * as CoordinatorApnsClient from "./CoordinatorApnsClient.ts";
import * as CoordinatorStore from "./CoordinatorStore.ts";

const DEFAULT_COMPLETION_CONFIRM_DELAY_MS = 3_000;
const DEFAULT_SWEEP_INTERVAL_MS = 60_000;
const DEFAULT_MEMBER_SYNC_INTERVAL_MS = 10 * 60_000;
const DEFAULT_OUTBOUND_TIMEOUT_MS = 10_000;
const WIDGET_LIMIT_REFRESH_TIMEOUT = "6 seconds";

const RUNNING_ACTIVITY_TTL_MS = 2 * 60 * 60_000;
const WAITING_ACTIVITY_TTL_MS = 24 * 60 * 60_000;
const TERMINAL_ACTIVITY_DISPLAY_TTL_MS = 15 * 60_000;
const TERMINAL_ALERT_FRESHNESS_MS = 2 * 60_000;
const MIN_LIVE_ACTIVITY_UPDATE_INTERVAL_MS = 15_000;
const FRESHLY_ARMED_GRACE_MS = 2 * 60_000;
const MAX_ACTIVITY_DETAIL_LENGTH = 160;
const REDACTED_FAILURE_DETAIL = "The agent run failed.";

const encodeAggregateJson = Schema.encodeSync(
  Schema.fromJsonString(RelayAgentActivityAggregateState),
);
const decodeAggregateJson = Schema.decodeUnknownOption(
  Schema.fromJsonString(RelayAgentActivityAggregateState),
);
const encodeMemberActivityJson = Schema.encodeSync(
  Schema.fromJsonString(CoordinatorMemberActivityRequest),
);
const encodeMemberSyncJson = Schema.encodeSync(Schema.fromJsonString(CoordinatorMemberSyncRequest));

export class CoordinatorRequestError extends Schema.TaggedError<CoordinatorRequestError>()(
  "CoordinatorRequestError",
  {
    reason: Schema.Literals([
      "hub_not_enabled",
      "self_invite_forbidden",
      "self_upstream_forbidden",
      "loopback_upstream_forbidden",
      "invalid_upstream_url",
      "invalid_apns_relay_url",
      "invalid_apns_relay_token",
    ]),
  },
) {
  override get message(): string {
    return `Invalid coordinator request (${this.reason}).`;
  }
}

export class CoordinatorMemberAuthError extends Schema.TaggedError<CoordinatorMemberAuthError>()(
  "CoordinatorMemberAuthError",
  {
    kind: Schema.Literals(["unauthorized", "forbidden"]),
    reason: Schema.Literals([
      "missing_bearer_token",
      "invalid_member_token",
      "coordinator_disabled",
    ]),
  },
) {
  override get message(): string {
    return `Coordinator member authentication failed (${this.reason}).`;
  }
}

export class CoordinatorOperationError extends Schema.TaggedError<CoordinatorOperationError>()(
  "CoordinatorOperationError",
  {
    operation: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Coordinator operation failed (${this.operation}).`;
  }
}

export interface CoordinatorServiceOptions {
  readonly completionConfirmDelayMs?: number;
  readonly sweepIntervalMs?: number;
  readonly memberSyncIntervalMs?: number;
  readonly outboundTimeoutMs?: number;
}

export class CoordinatorService extends Context.Service<
  CoordinatorService,
  {
    readonly start: () => Effect.Effect<void, never, Scope.Scope>;
    readonly drain: Effect.Effect<void>;
    readonly getState: Effect.Effect<CoordinatorStateResponse, CoordinatorOperationError>;
    readonly setRole: (
      input: CoordinatorSetRoleRequest,
    ) => Effect.Effect<CoordinatorStateResponse, CoordinatorOperationError>;
    readonly setApnsRelay: (
      input: CoordinatorSetApnsRelayRequest,
    ) => Effect.Effect<
      CoordinatorSetApnsRelayResponse,
      CoordinatorRequestError | CoordinatorOperationError
    >;
    readonly clearApnsRelay: Effect.Effect<CoordinatorStateResponse, CoordinatorOperationError>;
    readonly inviteMember: (
      input: CoordinatorInviteMemberRequest,
    ) => Effect.Effect<
      CoordinatorInviteMemberResponse,
      CoordinatorRequestError | CoordinatorOperationError
    >;
    readonly revokeMember: (
      memberEnvironmentId: EnvironmentId,
    ) => Effect.Effect<CoordinatorOkResponse, CoordinatorOperationError>;
    readonly setUpstream: (
      input: CoordinatorSetUpstreamRequest,
    ) => Effect.Effect<
      CoordinatorSetUpstreamResponse,
      CoordinatorRequestError | CoordinatorOperationError
    >;
    readonly clearUpstream: Effect.Effect<CoordinatorOkResponse, CoordinatorOperationError>;
    readonly registerDevice: (
      input: CoordinatorDeviceRegistrationRequest,
    ) => Effect.Effect<CoordinatorDeviceRegistrationResponse, CoordinatorOperationError>;
    readonly unregisterDevice: (
      deviceId: string,
    ) => Effect.Effect<CoordinatorOkResponse, CoordinatorOperationError>;
    readonly registerLiveActivity: (
      input: CoordinatorLiveActivityRegistrationRequest,
    ) => Effect.Effect<CoordinatorDeviceRegistrationResponse, CoordinatorOperationError>;
    readonly getWidgetSnapshot: (input: {
      readonly refreshLimits?: boolean;
    }) => Effect.Effect<CoordinatorWidgetSnapshot, CoordinatorOperationError>;
    readonly authenticateMemberBearer: (
      authorizationHeader: string | undefined,
    ) => Effect.Effect<EnvironmentId, CoordinatorMemberAuthError | CoordinatorOperationError>;
    readonly ingestMemberActivity: (
      memberEnvironmentId: EnvironmentId,
      input: CoordinatorMemberActivityRequest,
    ) => Effect.Effect<CoordinatorOkResponse, CoordinatorOperationError>;
    readonly syncMemberState: (
      memberEnvironmentId: EnvironmentId,
      input: CoordinatorMemberSyncRequest,
    ) => Effect.Effect<CoordinatorOkResponse, CoordinatorOperationError>;
    readonly ingestMemberUsage: (
      memberEnvironmentId: EnvironmentId,
      input: CoordinatorMemberUsageRequest,
    ) => Effect.Effect<CoordinatorOkResponse, CoordinatorOperationError>;
  }
>()("t3/coordinator/CoordinatorService") {}

interface ThreadNotificationState {
  lastPhase: AgentAwarenessPhase | null;
  lastAttentionKey: string | null;
  lastTerminalKey: string | null;
}

interface SubagentRequestEntry {
  readonly topLevelThreadId: ThreadId;
  readonly requestId: string;
}

interface MemberUsageSnapshot {
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly usageLimitSources: ReadonlyArray<UsageLimitSourceSnapshot>;
}

function shouldWatchCoordinatorEvent(
  event: OrchestrationV2DomainEvent,
  foreground: boolean,
): boolean {
  if (event.type === "thread.created" && event.payload.historyOrigin === "v1_import") {
    return false;
  }
  switch (event.type) {
    case "thread.created":
    case "thread.archived":
    case "thread.unarchived":
    case "thread.deleted":
    case "thread.metadata-updated":
    case "thread.pull-request-link-updated":
    case "thread.pull-request-synced":
    case "thread.issue-synced":
    case "thread.settled":
    case "thread.model-selection-updated":
    case "thread.provider-switched":
    case "run.created":
    case "run.updated":
    case "runtime-request.updated":
    case "subagent.updated":
    case "provider-thread.updated":
      return true;
    case "turn-item.updated":
      return (
        turnItemCanChangeUserWait(event.payload) ||
        (!foreground && turnItemUpdateCanEndBackgroundWork(event.payload))
      );
    default:
      return false;
  }
}

function parseIsoMs(value: string | null): number | null {
  if (value === null) {
    return null;
  }
  return Option.match(DateTime.make(value), {
    onNone: () => null,
    onSome: (dt) => dt.epochMilliseconds,
  });
}

function isTerminalPhase(phase: AgentAwarenessPhase): boolean {
  return phase === "completed" || phase === "failed";
}

function isAttentionPhase(phase: AgentAwarenessPhase): boolean {
  return phase === "waiting_for_approval" || phase === "waiting_for_input";
}

function isExpiredActivityState(state: RelayAgentActivityState, nowMs: number): boolean {
  const updatedAtMs = parseIsoMs(state.updatedAt);
  if (updatedAtMs === null) {
    return true;
  }
  if (state.phase === "running" || state.phase === "starting") {
    return nowMs - updatedAtMs > RUNNING_ACTIVITY_TTL_MS;
  }
  if (isAttentionPhase(state.phase)) {
    return nowMs - updatedAtMs > WAITING_ACTIVITY_TTL_MS;
  }
  return nowMs - updatedAtMs > TERMINAL_ACTIVITY_DISPLAY_TTL_MS;
}

function isFreshTerminal(updatedAt: string, nowMs: number): boolean {
  const updatedAtMs = parseIsoMs(updatedAt);
  return updatedAtMs !== null && nowMs - updatedAtMs <= TERMINAL_ALERT_FRESHNESS_MS;
}

function statusForPhase(phase: AgentAwarenessPhase): string {
  switch (phase) {
    case "waiting_for_approval":
      return "Approval";
    case "waiting_for_input":
      return "Input";
    case "completed":
      return "Done";
    case "failed":
      return "Failed";
    case "starting":
      return "Connecting";
    case "running":
      return "Working";
    case "stale":
      return "Waiting";
  }
}

function alertAllowedForPhase(
  preferences: CoordinatorPushPreferences,
  phase: AgentAwarenessPhase,
): boolean {
  switch (phase) {
    case "waiting_for_approval":
      return preferences.notifyOnApproval;
    case "waiting_for_input":
      return preferences.notifyOnInput;
    case "completed":
      return preferences.notifyOnCompletion;
    case "failed":
      return preferences.notifyOnFailure;
    default:
      return false;
  }
}

function aggregateRowKey(
  row: Pick<AgentActivityAggregateRow, "environmentId" | "threadId">,
): string {
  return `${row.environmentId}\0${row.threadId}`;
}

function rowPhasesChanged(
  previousAggregate: AgentActivityAggregateState,
  nextAggregate: AgentActivityAggregateState,
): boolean {
  if (previousAggregate.activities.length !== nextAggregate.activities.length) {
    return true;
  }
  const previousPhases = new Map(
    previousAggregate.activities.map((row) => [aggregateRowKey(row), row.phase]),
  );
  return nextAggregate.activities.some(
    (row) => previousPhases.get(aggregateRowKey(row)) !== row.phase,
  );
}

function aggregateNeedsAttention(aggregate: AgentActivityAggregateState): boolean {
  return aggregate.activities.some((row) => isAttentionPhase(row.phase));
}

function shouldSendLiveActivityUpdate(input: {
  readonly previousAggregate: AgentActivityAggregateState | null;
  readonly nextAggregate: AgentActivityAggregateState;
  readonly lastDeliveryAt: string | null;
  readonly hasAlert: boolean;
  readonly replay: boolean;
  readonly nowMs: number;
}): boolean {
  if (input.replay || input.previousAggregate === null) {
    return true;
  }
  const previousJson = encodeAggregateJson(input.previousAggregate);
  const nextJson = encodeAggregateJson(input.nextAggregate);
  if (previousJson === nextJson && !input.hasAlert) {
    return false;
  }
  if (input.hasAlert) {
    return true;
  }
  if (input.previousAggregate.activeCount !== input.nextAggregate.activeCount) {
    return true;
  }
  if (aggregateNeedsAttention(input.nextAggregate)) {
    return true;
  }
  if (rowPhasesChanged(input.previousAggregate, input.nextAggregate)) {
    return true;
  }
  const lastDeliveryAtMs = parseIsoMs(input.lastDeliveryAt);
  return (
    lastDeliveryAtMs === null ||
    input.nowMs - lastDeliveryAtMs >= MIN_LIVE_ACTIVITY_UPDATE_INTERVAL_MS
  );
}

function sanitizeActivityState(
  state: RelayAgentActivityState,
  boundEnvironmentId?: EnvironmentId,
  boundThreadId?: ThreadId,
): RelayAgentActivityState {
  const environmentId = boundEnvironmentId ?? state.environmentId;
  const threadId = boundThreadId ?? state.threadId;
  const { detail: rawDetail, ...rest } = state;
  const detail = (state.phase === "failed" ? REDACTED_FAILURE_DETAIL : rawDetail)
    ?.trim()
    .slice(0, MAX_ACTIVITY_DETAIL_LENGTH)
    .trim();
  return {
    ...rest,
    environmentId,
    threadId,
    deepLink: `/threads/${encodeURIComponent(environmentId)}/${encodeURIComponent(threadId)}`,
    ...(detail ? { detail } : {}),
  };
}

function compactProviderForWidget(provider: ServerProvider): ServerProvider {
  return {
    ...provider,
    models: [],
    slashCommands: [],
    skills: [],
  };
}

function providerCheckedAt(provider: ServerProvider): string {
  return provider.usageLimits?.checkedAt ?? provider.checkedAt;
}

function mergeProviders(
  providerLists: ReadonlyArray<ReadonlyArray<ServerProvider>>,
): ReadonlyArray<ServerProvider> {
  const byInstanceId = new Map<string, ServerProvider>();
  for (const list of providerLists) {
    for (const raw of list) {
      const compact = compactProviderForWidget(raw);
      const existing = byInstanceId.get(compact.instanceId);
      if (!existing) {
        byInstanceId.set(compact.instanceId, compact);
        continue;
      }
      const existingHasLimits = existing.usageLimits !== undefined;
      const nextHasLimits = compact.usageLimits !== undefined;
      if (nextHasLimits && !existingHasLimits) {
        byInstanceId.set(compact.instanceId, compact);
        continue;
      }
      if (nextHasLimits === existingHasLimits) {
        if (providerCheckedAt(compact).localeCompare(providerCheckedAt(existing)) > 0) {
          byInstanceId.set(compact.instanceId, compact);
        }
      }
    }
  }
  return [...byInstanceId.values()];
}

function mergeUsageLimitSources(
  sourceLists: ReadonlyArray<ReadonlyArray<UsageLimitSourceSnapshot>>,
): ReadonlyArray<UsageLimitSourceSnapshot> {
  const byId = new Map<string, UsageLimitSourceSnapshot>();
  for (const list of sourceLists) {
    for (const source of list) {
      const existing = byId.get(source.id);
      if (!existing || source.checkedAt.localeCompare(existing.checkedAt) > 0) {
        byId.set(source.id, source);
      }
    }
  }
  return [...byId.values()];
}

function isLoopbackHost(hostname: string): boolean {
  const normalized = hostname
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, "");
  return (
    normalized === "localhost" ||
    normalized.endsWith(".localhost") ||
    normalized === "0.0.0.0" ||
    normalized === "::1" ||
    normalized === "0:0:0:0:0:0:0:1" ||
    normalized.startsWith("127.") ||
    normalized.startsWith("::ffff:127.")
  );
}

function validateAndNormalizeCoordinatorUrl(
  rawUrl: string,
): Effect.Effect<string, CoordinatorRequestError> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return Effect.fail(new CoordinatorRequestError({ reason: "invalid_upstream_url" }));
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return Effect.fail(new CoordinatorRequestError({ reason: "invalid_upstream_url" }));
  }
  if (isLoopbackHost(parsed.hostname)) {
    return Effect.fail(new CoordinatorRequestError({ reason: "loopback_upstream_forbidden" }));
  }
  return Effect.succeed(parsed.toString().replace(/\/+$/u, ""));
}

function validateAndNormalizeApnsRelayUrl(
  rawUrl: string,
): Effect.Effect<string, CoordinatorRequestError> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return Effect.fail(new CoordinatorRequestError({ reason: "invalid_apns_relay_url" }));
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return Effect.fail(new CoordinatorRequestError({ reason: "invalid_apns_relay_url" }));
  }
  const cleanedPath = parsed.pathname.replace(/\/setup\/?$/i, "").replace(/\/+$/u, "");
  return Effect.succeed(`${parsed.origin}${cleanedPath}`);
}

function parseBearerToken(authorizationHeader: string | undefined): string | null {
  if (!authorizationHeader) {
    return null;
  }
  const match = /^Bearer\s+(.+)$/i.exec(authorizationHeader.trim());
  const token = match?.[1]?.trim();
  return token && token.length > 0 ? token : null;
}

function waitingSubagentUserWait(
  thread: AgentAwarenessThread | null,
): { readonly id: string; readonly waitsForInput: boolean } | null {
  return thread !== null && thread.archivedAt === null ? subagentUserWait(thread) : null;
}

function hasSideChatResult(environmentId: EnvironmentId, thread: AgentAwarenessThread): boolean {
  return (
    thread.lineage.sideChat === true &&
    thread.archivedAt === null &&
    projectThreadAwarenessV2({ environmentId, project: { title: "" }, thread }) !== null
  );
}

function isSnoozedCompletion(
  thread: AgentAwarenessThread,
  state: { readonly phase: string } | null,
): boolean {
  if (state?.phase !== "completed" || thread.latestRunCompletedAt == null) {
    return false;
  }
  const completedAt = DateTime.toEpochMillis(thread.latestRunCompletedAt);
  if (thread.snoozedAt != null && completedAt < DateTime.toEpochMillis(thread.snoozedAt)) {
    return false;
  }
  return isSnoozed(thread, completedAt);
}

function threadKey(environmentId: EnvironmentId, threadId: ThreadId): string {
  return `${environmentId}\0${threadId}`;
}

function localPublishIdentity(
  state: RelayAgentActivityState | null,
  requestKey: string | undefined,
): string {
  if (state === null) {
    return "null";
  }
  return `${state.phase}|${state.projectTitle}|${state.threadTitle}|${state.modelTitle}|${state.detail ?? ""}|${requestKey ?? ""}`;
}

export const makeWithOptions = Effect.fn("CoordinatorService.makeWithOptions")(function* (
  options?: CoordinatorServiceOptions,
) {
  const store = yield* CoordinatorStore.CoordinatorStore;
  const apnsClient = yield* CoordinatorApnsClient.CoordinatorApnsClient;
  const serverEnvironment = yield* ServerEnvironment.ServerEnvironment;
  const threadManagement = yield* ThreadManagementService.ThreadManagementService;
  const projectStore = yield* ProjectStore.ProjectStoreV2;
  const providerRegistry = yield* ProviderRegistry.ProviderRegistry;
  const usageLimitSources = yield* UsageLimitSources.UsageLimitSources;
  const httpClient = yield* HttpClient.HttpClient;
  const serviceScope = yield* Effect.scope;

  const completionConfirmDelayMs =
    options?.completionConfirmDelayMs ?? DEFAULT_COMPLETION_CONFIRM_DELAY_MS;
  const sweepIntervalMs = options?.sweepIntervalMs ?? DEFAULT_SWEEP_INTERVAL_MS;
  const memberSyncIntervalMs = options?.memberSyncIntervalMs ?? DEFAULT_MEMBER_SYNC_INTERVAL_MS;
  const outboundTimeoutMs = options?.outboundTimeoutMs ?? DEFAULT_OUTBOUND_TIMEOUT_MS;

  // Hub state (in-memory activity & usage cache across local + members).
  const activitiesByMember = new Map<EnvironmentId, Map<ThreadId, RelayAgentActivityState>>();
  const usageByMember = new Map<EnvironmentId, MemberUsageSnapshot>();
  const notifiedByThread = new Map<string, ThreadNotificationState>();

  // Local watcher state.
  const subagentRequests = new Map<ThreadId, SubagentRequestEntry>();
  const publishedLocalIdentityByThread = new Map<ThreadId, string>();
  const confirmDeadlinesByThread = new Map<ThreadId, number>();

  const currentActivities = (nowMs: number): Array<AgentAwarenessState> => {
    const rows: Array<AgentAwarenessState> = [];
    for (const memberMap of activitiesByMember.values()) {
      for (const state of memberMap.values()) {
        if (!isExpiredActivityState(state, nowMs)) {
          rows.push({
            environmentId: state.environmentId,
            threadId: state.threadId,
            projectTitle: state.projectTitle,
            threadTitle: state.threadTitle,
            phase: state.phase,
            headline: state.headline,
            modelTitle: state.modelTitle,
            updatedAt: state.updatedAt,
            deepLink: state.deepLink,
            ...(state.detail === undefined ? {} : { detail: state.detail }),
          });
        }
      }
    }
    return rows;
  };

  const pruneExpiredActivities = (nowMs: number): boolean => {
    let pruned = false;
    for (const [envId, memberMap] of activitiesByMember.entries()) {
      for (const [threadId, state] of memberMap.entries()) {
        if (isExpiredActivityState(state, nowMs)) {
          memberMap.delete(threadId);
          pruned = true;
        }
      }
      if (memberMap.size === 0) {
        activitiesByMember.delete(envId);
      }
    }
    return pruned;
  };

  const evaluateAlertTransition = (input: {
    readonly state: RelayAgentActivityState | null;
    readonly environmentId: EnvironmentId;
    readonly threadId: ThreadId;
    readonly requestKey?: string;
    readonly allowAlert: boolean;
    readonly nowMs: number;
  }): RelayAgentActivityState | null => {
    const key = threadKey(input.environmentId, input.threadId);
    const prev = notifiedByThread.get(key) ?? {
      lastPhase: null,
      lastAttentionKey: null,
      lastTerminalKey: null,
    };
    const state = input.state;
    if (state === null) {
      notifiedByThread.set(key, {
        ...prev,
        lastPhase: null,
      });
      return null;
    }

    if (isAttentionPhase(state.phase)) {
      const nextAttentionKey =
        input.requestKey !== undefined
          ? `${state.phase}:${input.requestKey}`
          : prev.lastPhase === state.phase && prev.lastAttentionKey !== null
            ? prev.lastAttentionKey
            : `${state.phase}:${state.updatedAt}`;
      const isNewAttention =
        nextAttentionKey !== prev.lastAttentionKey &&
        (prev.lastPhase !== state.phase || input.requestKey !== undefined);
      notifiedByThread.set(key, {
        ...prev,
        lastPhase: state.phase,
        lastAttentionKey: nextAttentionKey,
      });
      return input.allowAlert && isNewAttention ? state : null;
    }

    if (isTerminalPhase(state.phase)) {
      const nextTerminalKey = `${state.phase}:${state.updatedAt}`;
      const isNewTerminal =
        prev.lastPhase !== state.phase &&
        nextTerminalKey !== prev.lastTerminalKey &&
        isFreshTerminal(state.updatedAt, input.nowMs);
      notifiedByThread.set(key, {
        ...prev,
        lastPhase: state.phase,
        lastTerminalKey: nextTerminalKey,
      });
      return input.allowAlert && isNewTerminal ? state : null;
    }

    notifiedByThread.set(key, {
      ...prev,
      lastPhase: state.phase,
    });
    return null;
  };

  const deliverToDevice = Effect.fnUntraced(function* (input: {
    readonly device: CoordinatorStore.StoredCoordinatorDevice;
    readonly aggregate: AgentActivityAggregateState | null;
    readonly alertState: RelayAgentActivityState | null;
    readonly relay: CoordinatorApnsClient.CoordinatorApnsRelayConfig | null;
    readonly replay: boolean;
    readonly nowMs: number;
    readonly nowIso: string;
  }) {
    if (input.relay === null && !apnsClient.isConfigured) {
      return;
    }
    const { device, aggregate, alertState, relay, replay, nowMs, nowIso } = input;
    const relayOption = relay === null ? {} : { relay };

    // Case 1: Live Activity is registered.
    if (device.activityPushToken !== null) {
      if (!device.preferences.liveActivitiesEnabled) {
        const endResult = yield* apnsClient
          .sendLiveActivity({
            token: device.activityPushToken,
            apsEnvironment: device.apsEnvironment,
            bundleId: device.bundleId,
            event: "end",
            state: null,
            alert: null,
            ...relayOption,
          })
          .pipe(
            Effect.catch((cause) =>
              Effect.logWarning("Coordinator APNs Live Activity end failed", {
                deviceId: device.deviceId,
                cause,
              }).pipe(Effect.as(null)),
            ),
          );
        if (
          endResult !== null &&
          (endResult.ok || CoordinatorApnsClient.isPermanentApnsTokenFailure(endResult))
        ) {
          yield* store
            .clearDeviceToken({ deviceId: device.deviceId, kind: "liveActivity" })
            .pipe(Effect.ignore);
        }
        // Fall through to standard alert push if notificationsEnabled is true.
      } else {
        if (aggregate === null) {
          const armedAtMs = parseIsoMs(device.remoteStartedAt);
          if (armedAtMs !== null && nowMs - armedAtMs < FRESHLY_ARMED_GRACE_MS) {
            return;
          }
          const endResult = yield* apnsClient
            .sendLiveActivity({
              token: device.activityPushToken,
              apsEnvironment: device.apsEnvironment,
              bundleId: device.bundleId,
              event: "end",
              state: null,
              alert: null,
              ...relayOption,
            })
            .pipe(
              Effect.catch((cause) =>
                Effect.logWarning("Coordinator APNs Live Activity end failed", {
                  deviceId: device.deviceId,
                  cause,
                }).pipe(Effect.as(null)),
              ),
            );
          if (endResult !== null) {
            if (endResult.ok) {
              yield* store
                .markLiveActivityDelivery({
                  deviceId: device.deviceId,
                  lastAggregateJson: null,
                  deliveredAt: nowIso,
                  clearActivityToken: true,
                })
                .pipe(Effect.ignore);
            } else if (CoordinatorApnsClient.isPermanentApnsTokenFailure(endResult)) {
              yield* store
                .clearDeviceToken({ deviceId: device.deviceId, kind: "liveActivity" })
                .pipe(Effect.ignore);
            }
          }
          return;
        }

        const deviceAlert =
          !replay &&
          alertState !== null &&
          alertAllowedForPhase(device.preferences, alertState.phase)
            ? {
                title: alertState.threadTitle,
                body: `${statusForPhase(alertState.phase)}: ${alertState.projectTitle}`,
              }
            : null;

        const previousAggregate =
          device.lastAggregateJson === null
            ? null
            : Option.getOrNull(decodeAggregateJson(device.lastAggregateJson));

        if (
          !shouldSendLiveActivityUpdate({
            previousAggregate,
            nextAggregate: aggregate,
            lastDeliveryAt: device.lastLiveActivityDeliveryAt,
            hasAlert: deviceAlert !== null,
            replay,
            nowMs,
          })
        ) {
          return;
        }

        const updateResult = yield* apnsClient
          .sendLiveActivity({
            token: device.activityPushToken,
            apsEnvironment: device.apsEnvironment,
            bundleId: device.bundleId,
            event: "update",
            state: aggregate,
            alert: deviceAlert,
            ...relayOption,
          })
          .pipe(
            Effect.catch((cause) =>
              Effect.logWarning("Coordinator APNs Live Activity update failed", {
                deviceId: device.deviceId,
                cause,
              }).pipe(Effect.as(null)),
            ),
          );
        if (updateResult !== null) {
          if (updateResult.ok) {
            yield* store
              .markLiveActivityDelivery({
                deviceId: device.deviceId,
                lastAggregateJson: encodeAggregateJson(aggregate),
                deliveredAt: nowIso,
              })
              .pipe(Effect.ignore);
          } else if (CoordinatorApnsClient.isPermanentApnsTokenFailure(updateResult)) {
            yield* store
              .clearDeviceToken({ deviceId: device.deviceId, kind: "liveActivity" })
              .pipe(Effect.ignore);
          }
        }
        return;
      }
    }

    // Case 2: Standard alert push fallback when no active Live Activity.
    if (
      !replay &&
      device.pushToken !== null &&
      device.preferences.notificationsEnabled &&
      alertState !== null &&
      alertAllowedForPhase(device.preferences, alertState.phase)
    ) {
      const pushResult = yield* apnsClient
        .sendNotification({
          token: device.pushToken,
          apsEnvironment: device.apsEnvironment,
          bundleId: device.bundleId,
          title: alertState.threadTitle,
          body: `${statusForPhase(alertState.phase)}: ${alertState.projectTitle}`,
          environmentId: alertState.environmentId,
          threadId: alertState.threadId,
          deepLink: alertState.deepLink,
          ...relayOption,
        })
        .pipe(
          Effect.catch((cause) =>
            Effect.logWarning("Coordinator APNs alert push failed", {
              deviceId: device.deviceId,
              cause,
            }).pipe(Effect.as(null)),
          ),
        );
      if (pushResult !== null && CoordinatorApnsClient.isPermanentApnsTokenFailure(pushResult)) {
        yield* store
          .clearDeviceToken({ deviceId: device.deviceId, kind: "push" })
          .pipe(Effect.ignore);
      }
    }
  });

  const deliverHubUpdate = Effect.fnUntraced(function* (input: {
    readonly alertState: RelayAgentActivityState | null;
    readonly targetDeviceId?: string;
    readonly replay?: boolean;
  }) {
    const hub = yield* store.getHubConfig.pipe(Effect.orElseSucceed(() => null));
    if (hub === null || !hub.enabled || hub.devices.length === 0) {
      return;
    }
    const storedRelay = yield* store.getApnsRelay.pipe(Effect.orElseSucceed(() => null));
    const relay =
      storedRelay === null ? null : { url: storedRelay.config.url, token: storedRelay.token };
    const now = yield* DateTime.now;
    const nowMs = DateTime.toEpochMillis(now);
    const nowIso = DateTime.formatIso(now);
    const aggregate = aggregateAgentAwarenessStates(currentActivities(nowMs), nowMs);
    const devices =
      input.targetDeviceId !== undefined
        ? hub.devices.filter((d) => d.deviceId === input.targetDeviceId)
        : hub.devices;

    yield* Effect.forEach(
      devices,
      (device) =>
        deliverToDevice({
          device,
          aggregate,
          alertState: input.alertState,
          relay,
          replay: input.replay ?? false,
          nowMs,
          nowIso,
        }),
      { concurrency: 4, discard: true },
    );
  });

  const sweepHubOnce = Effect.fn("CoordinatorService.sweepHubOnce")(function* () {
    const hub = yield* store.getHubConfig.pipe(Effect.orElseSucceed(() => null));
    if (hub === null || !hub.enabled) {
      return;
    }
    const storedRelay = yield* store.getApnsRelay.pipe(Effect.orElseSucceed(() => null));
    const relay =
      storedRelay === null ? null : { url: storedRelay.config.url, token: storedRelay.token };
    const now = yield* DateTime.now;
    const nowMs = DateTime.toEpochMillis(now);
    const nowIso = DateTime.formatIso(now);
    const pruned = pruneExpiredActivities(nowMs);
    const aggregate = aggregateAgentAwarenessStates(currentActivities(nowMs), nowMs);

    for (const device of hub.devices) {
      if (device.activityPushToken === null) {
        continue;
      }
      const lastDeliveryMs = parseIsoMs(device.lastLiveActivityDeliveryAt);
      const armedAtMs = parseIsoMs(device.remoteStartedAt);
      const withinGrace = armedAtMs !== null && nowMs - armedAtMs < FRESHLY_ARMED_GRACE_MS;

      if (aggregate === null) {
        if (withinGrace) {
          continue;
        }
        const idleExpired =
          lastDeliveryMs === null || nowMs - lastDeliveryMs > TERMINAL_ACTIVITY_DISPLAY_TTL_MS;
        if (idleExpired || pruned) {
          yield* deliverToDevice({
            device,
            aggregate: null,
            alertState: null,
            relay,
            replay: false,
            nowMs,
            nowIso,
          });
        }
      } else if (
        aggregate.activeCount === 0 &&
        lastDeliveryMs !== null &&
        nowMs - lastDeliveryMs > TERMINAL_ACTIVITY_DISPLAY_TTL_MS
      ) {
        yield* deliverToDevice({
          device,
          aggregate: null,
          alertState: null,
          relay,
          replay: false,
          nowMs,
          nowIso,
        });
      } else if (pruned) {
        yield* deliverToDevice({
          device,
          aggregate,
          alertState: null,
          relay,
          replay: false,
          nowMs,
          nowIso,
        });
      }
    }
  });

  const collectLocalSnapshot = Effect.fn("CoordinatorService.collectLocalSnapshot")(function* (
    refreshLimits: boolean,
  ) {
    if (refreshLimits) {
      yield* Effect.all([usageLimitSources.refresh, providerRegistry.refreshUsageLimits()], {
        concurrency: "unbounded",
        discard: true,
      }).pipe(Effect.timeoutOption(WIDGET_LIMIT_REFRESH_TIMEOUT), Effect.ignore);
    }

    const [descriptor, shellSnapshot, projects, providers, sources, now] = yield* Effect.all(
      [
        serverEnvironment.getDescriptor,
        threadManagement.getShellSnapshot({ location: "active" }),
        projectStore.listShells(),
        providerRegistry.getProviders,
        usageLimitSources.current,
        DateTime.now,
      ],
      { concurrency: "unbounded" },
    );

    const nowMs = DateTime.toEpochMillis(now);
    const activities = projectThreadsToAgentAwarenessStates({
      environmentId: descriptor.environmentId,
      projects,
      threads: shellSnapshot.threads,
      nowMs,
    }).map((state) => sanitizeActivityState(state, descriptor.environmentId, state.threadId));

    return {
      descriptor,
      activities,
      providers: providers.map(compactProviderForWidget),
      usageLimitSources: sources,
      now,
    };
  });

  const ingestLocalSnapshotIntoHub = Effect.fn("CoordinatorService.ingestLocalSnapshotIntoHub")(
    function* (baselineOnly: boolean) {
      const snapshot = yield* collectLocalSnapshot(false).pipe(Effect.orElseSucceed(() => null));
      if (snapshot === null) {
        return;
      }
      const nowMs = DateTime.toEpochMillis(snapshot.now);
      const envId = snapshot.descriptor.environmentId;
      const memberMap = new Map<ThreadId, RelayAgentActivityState>();
      for (const state of snapshot.activities) {
        memberMap.set(state.threadId, state);
        evaluateAlertTransition({
          state,
          environmentId: envId,
          threadId: state.threadId,
          allowAlert: !baselineOnly,
          nowMs,
        });
      }
      if (memberMap.size > 0) {
        activitiesByMember.set(envId, memberMap);
      } else {
        activitiesByMember.delete(envId);
      }
      usageByMember.set(envId, {
        providers: snapshot.providers,
        usageLimitSources: snapshot.usageLimitSources,
      });
    },
  );

  const postUpstreamSync = Effect.fn("CoordinatorService.postUpstreamSync")(function* (input: {
    readonly coordinatorUrl: string;
    readonly memberToken: string;
    readonly payload: CoordinatorMemberSyncRequest;
  }): Effect.fn.Return<{
    readonly ok: boolean;
    readonly status: CoordinatorUpstreamStatus;
    readonly error?: string;
  }> {
    const body = encodeMemberSyncJson(input.payload);
    const request = HttpClientRequest.put(
      `${input.coordinatorUrl}/api/coordinator/members/sync`,
    ).pipe(
      HttpClientRequest.bearerToken(input.memberToken),
      HttpClientRequest.bodyText(body, "application/json"),
    );
    return yield* httpClient.execute(request).pipe(
      Effect.timeout(Duration.millis(outboundTimeoutMs)),
      Effect.map((response) => {
        if (response.status >= 200 && response.status < 300) {
          return { ok: true, status: "connected" as const };
        }
        if (response.status === 401 || response.status === 403) {
          return {
            ok: false,
            status: "unauthorized" as const,
            error: "Coordinator rejected the member token.",
          };
        }
        return {
          ok: false,
          status: "unreachable" as const,
          error: `Coordinator returned HTTP ${response.status}.`,
        };
      }),
      Effect.orElseSucceed(() => ({
        ok: false,
        status: "unreachable" as const,
        error: "Unable to reach coordinator.",
      })),
    );
  });

  const postUpstreamActivity = Effect.fn("CoordinatorService.postUpstreamActivity")(
    function* (input: {
      readonly coordinatorUrl: string;
      readonly memberToken: string;
      readonly payload: CoordinatorMemberActivityRequest;
    }) {
      const body = encodeMemberActivityJson(input.payload);
      const request = HttpClientRequest.post(
        `${input.coordinatorUrl}/api/coordinator/members/activity`,
      ).pipe(
        HttpClientRequest.bearerToken(input.memberToken),
        HttpClientRequest.bodyText(body, "application/json"),
      );
      const outcome = yield* httpClient.execute(request).pipe(
        Effect.timeout(Duration.millis(outboundTimeoutMs)),
        Effect.map((response) => {
          if (response.status >= 200 && response.status < 300) {
            return { status: "connected" as const, error: null };
          }
          if (response.status === 401 || response.status === 403) {
            return {
              status: "unauthorized" as const,
              error: "Coordinator rejected the member token.",
            };
          }
          return {
            status: "unreachable" as const,
            error: `Coordinator returned HTTP ${response.status}.`,
          };
        }),
        Effect.orElseSucceed(() => ({
          status: "unreachable" as const,
          error: "Unable to reach coordinator.",
        })),
      );
      const nowIso = DateTime.formatIso(yield* DateTime.now);
      yield* store
        .recordUpstreamSyncOutcome({
          status: outcome.status,
          ...(outcome.status === "connected" ? { lastSyncedAt: nowIso } : {}),
          lastError: outcome.error,
        })
        .pipe(Effect.ignore);
    },
  );

  const syncLocalToUpstream = Effect.fn("CoordinatorService.syncLocalToUpstream")(function* () {
    const upstream = yield* store.getUpstream.pipe(Effect.orElseSucceed(() => null));
    if (upstream === null) {
      return;
    }
    const snapshot = yield* collectLocalSnapshot(false).pipe(Effect.orElseSucceed(() => null));
    if (snapshot === null) {
      return;
    }
    const result = yield* postUpstreamSync({
      coordinatorUrl: upstream.config.coordinatorUrl,
      memberToken: upstream.memberToken,
      payload: {
        activities: snapshot.activities,
        providers: snapshot.providers,
        ...(snapshot.usageLimitSources.length > 0
          ? { usageLimitSources: snapshot.usageLimitSources }
          : {}),
      },
    });
    const nowIso = DateTime.formatIso(snapshot.now);
    yield* store
      .recordUpstreamSyncOutcome({
        status: result.status,
        ...(result.ok ? { lastSyncedAt: nowIso } : {}),
        lastError: result.error ?? null,
      })
      .pipe(Effect.ignore);
  });

  const ingestActivityInternal = Effect.fnUntraced(function* (input: {
    readonly environmentId: EnvironmentId;
    readonly threadId: ThreadId;
    readonly state: RelayAgentActivityState | null;
    readonly requestKey?: string;
    readonly allowAlert: boolean;
  }) {
    const nowMs = yield* Clock.currentTimeMillis;
    const sanitized =
      input.state === null
        ? null
        : sanitizeActivityState(input.state, input.environmentId, input.threadId);
    let memberMap = activitiesByMember.get(input.environmentId);
    if (sanitized === null) {
      memberMap?.delete(input.threadId);
      if (memberMap && memberMap.size === 0) {
        activitiesByMember.delete(input.environmentId);
      }
    } else {
      if (!memberMap) {
        memberMap = new Map();
        activitiesByMember.set(input.environmentId, memberMap);
      }
      memberMap.set(input.threadId, sanitized);
    }

    const alertState = evaluateAlertTransition({
      state: sanitized,
      environmentId: input.environmentId,
      threadId: input.threadId,
      ...(input.requestKey === undefined ? {} : { requestKey: input.requestKey }),
      allowAlert: input.allowAlert,
      nowMs,
    });

    yield* deliverHubUpdate({ alertState });
  });

  // Local thread watcher helpers.
  const readAwarenessThread = (threadId: ThreadId) =>
    threadManagement.getAgentAwarenessSnapshot(threadId).pipe(
      Effect.map((snapshot) => snapshot.threads[0] ?? null),
      Effect.orElseSucceed(() => null),
    );

  const findTopLevelThreadId = Effect.fnUntraced(function* (child: AgentAwarenessThread) {
    const seen = new Set<ThreadId>([child.id]);
    let current: AgentAwarenessThread | null = child;
    while (
      current?.lineage.relationshipToParent === "subagent" ||
      current?.lineage.sideChat === true
    ) {
      const parentId: ThreadId | null = current.lineage.parentThreadId;
      if (parentId === null || seen.has(parentId)) {
        return null;
      }
      seen.add(parentId);
      current = yield* readAwarenessThread(parentId);
    }
    return current?.id ?? null;
  });

  let enqueueLocalThread: (threadId: ThreadId) => Effect.Effect<void> = () => Effect.void;

  const trackSubagentRequest = Effect.fnUntraced(function* (
    threadId: ThreadId,
    threadShell: AgentAwarenessThread | null,
    enqueueParent: boolean,
  ) {
    const wait = waitingSubagentUserWait(threadShell);
    const previous = subagentRequests.get(threadId);
    if (threadShell === null || wait === null) {
      if (previous === undefined) {
        return;
      }
      subagentRequests.delete(threadId);
      if (enqueueParent) {
        yield* enqueueLocalThread(previous.topLevelThreadId);
      }
      return;
    }
    const topLevelThreadId =
      previous?.topLevelThreadId ?? (yield* findTopLevelThreadId(threadShell));
    if (topLevelThreadId === null) {
      return;
    }
    subagentRequests.set(threadId, { topLevelThreadId, requestId: wait.id });
    if (enqueueParent) {
      yield* enqueueLocalThread(topLevelThreadId);
    }
  });

  const currentSubagentRequestFor = Effect.fnUntraced(function* (topLevelThreadId: ThreadId) {
    let pending: SubagentRequestAwareness | null = null;
    for (const [childId, entry] of subagentRequests.entries()) {
      if (entry.topLevelThreadId !== topLevelThreadId) {
        continue;
      }
      const child = yield* readAwarenessThread(childId);
      const wait = waitingSubagentUserWait(child);
      if (child === null || wait === null) {
        subagentRequests.delete(childId);
        continue;
      }
      if (wait.id !== entry.requestId) {
        subagentRequests.set(childId, { ...entry, requestId: wait.id });
      }
      if (pending === null || DateTime.isGreaterThan(child.updatedAt, pending.updatedAt)) {
        pending = {
          requestId: wait.id,
          updatedAt: child.updatedAt,
          waitsForInput: wait.waitsForInput,
        };
      }
    }
    return pending;
  });

  const scheduleCompletionConfirm = (threadId: ThreadId) =>
    Effect.forkIn(
      Effect.sleep(Duration.millis(completionConfirmDelayMs)).pipe(
        Effect.andThen(enqueueLocalThread(threadId)),
        Effect.catchCause((cause) =>
          Cause.hasInterruptsOnly(cause)
            ? Effect.void
            : Effect.logWarning("Coordinator completion confirmation failed", {
                threadId,
                cause: Cause.pretty(cause),
              }),
        ),
      ),
      serviceScope,
    ).pipe(Effect.asVoid);

  const processLocalThread = Effect.fn("CoordinatorService.processLocalThread")(function* (
    threadId: ThreadId,
  ) {
    const hub = yield* store.getHubConfig.pipe(Effect.orElseSucceed(() => null));
    const upstream =
      hub?.enabled === true
        ? null
        : yield* store.getUpstream.pipe(Effect.orElseSucceed(() => null));
    const role: "coordinator" | "member" | "standalone" =
      hub?.enabled === true ? "coordinator" : upstream !== null ? "member" : "standalone";

    const threadShell = yield* readAwarenessThread(threadId);
    yield* trackSubagentRequest(threadId, threadShell, role !== "standalone");

    if (role === "standalone") {
      return;
    }

    const environmentId = yield* serverEnvironment.getEnvironmentId;
    const previousIdentity = publishedLocalIdentityByThread.get(threadId);
    const hasLivePublished = previousIdentity !== undefined && previousIdentity !== "null";

    if (
      threadShell !== null &&
      !isListedThreadLineage(threadShell.lineage) &&
      !hasLivePublished &&
      (!confirmDeadlinesByThread.has(threadId) || threadShell.activeRunId !== null) &&
      !hasSideChatResult(environmentId, threadShell)
    ) {
      confirmDeadlinesByThread.delete(threadId);
      return;
    }

    const activeThread =
      threadShell !== null && threadShell.archivedAt === null ? threadShell : null;
    const projects = activeThread
      ? yield* projectStore.listShells().pipe(Effect.orElseSucceed(() => []))
      : [];
    const project: OrchestrationProjectShell | undefined = activeThread
      ? projects.find((p) => p.id === activeThread.projectId)
      : undefined;

    const subagentWait = yield* currentSubagentRequestFor(threadId);
    const projected =
      activeThread && project
        ? projectThreadAwarenessV2({
            environmentId,
            project,
            thread: activeThread,
            pendingSubagentRequest: subagentWait,
          })
        : null;

    const state =
      projected !== null && activeThread !== null && !isSnoozedCompletion(activeThread, projected)
        ? sanitizeActivityState(projected, environmentId, threadId)
        : null;

    const requestKey =
      subagentWait?.requestId ??
      (activeThread?.pendingRuntimeRequest?.kind !== "auth_refresh"
        ? activeThread?.pendingRuntimeRequest?.id
        : undefined);

    const identity = localPublishIdentity(state, requestKey);
    if (previousIdentity === identity) {
      confirmDeadlinesByThread.delete(threadId);
      return;
    }

    // Defer completion slightly so rapid continuations don't buzz prematurely.
    if (state?.phase === "completed" && completionConfirmDelayMs > 0) {
      const nowMs = yield* Clock.currentTimeMillis;
      const deadline = confirmDeadlinesByThread.get(threadId);
      if (deadline === undefined) {
        confirmDeadlinesByThread.set(threadId, nowMs + completionConfirmDelayMs);
        yield* scheduleCompletionConfirm(threadId);
        return;
      }
      if (nowMs < deadline) {
        return;
      }
    }
    confirmDeadlinesByThread.delete(threadId);
    publishedLocalIdentityByThread.set(threadId, identity);

    if (role === "coordinator") {
      yield* ingestActivityInternal({
        environmentId,
        threadId,
        state,
        ...(requestKey === undefined ? {} : { requestKey }),
        allowAlert: true,
      });
    } else if (upstream !== null) {
      yield* postUpstreamActivity({
        coordinatorUrl: upstream.config.coordinatorUrl,
        memberToken: upstream.memberToken,
        payload: {
          threadId,
          state,
          ...(requestKey === undefined ? {} : { requestKey }),
        },
      });
    }
  });

  const queuedThreads = new Set<ThreadId>();
  const worker = yield* makeDrainableWorker((threadId: ThreadId) =>
    Effect.sync(() => {
      queuedThreads.delete(threadId);
    }).pipe(
      Effect.andThen(
        processLocalThread(threadId).pipe(
          Effect.catchCause((cause) =>
            Cause.hasInterruptsOnly(cause)
              ? Effect.void
              : Effect.logWarning("Coordinator local thread processing failed", {
                  threadId,
                  cause: Cause.pretty(cause),
                }),
          ),
        ),
      ),
    ),
  );

  enqueueLocalThread = (threadId: ThreadId) =>
    Effect.suspend(() => {
      if (queuedThreads.has(threadId)) {
        return Effect.void;
      }
      queuedThreads.add(threadId);
      return worker.enqueue(threadId);
    }).pipe(Effect.uninterruptible);

  const baselineLocalThreads = Effect.fn("CoordinatorService.baselineLocalThreads")(function* () {
    const [environmentId, projects, awarenessSnapshot, now] = yield* Effect.all(
      [
        serverEnvironment.getEnvironmentId,
        projectStore.listShells().pipe(Effect.orElseSucceed(() => [])),
        threadManagement
          .getAgentAwarenessSnapshot()
          .pipe(
            Effect.orElseSucceed(() => ({ threads: [] as ReadonlyArray<AgentAwarenessThread> })),
          ),
        DateTime.now,
      ],
      { concurrency: "unbounded" },
    );

    // Baseline any live waiting subagents without triggering parent alerts.
    const activeIndex = yield* threadManagement
      .listActiveShellIndex()
      .pipe(Effect.orElseSucceed(() => []));
    const liveSubagents = yield* Effect.forEach(
      activeIndex.filter(
        (entry) =>
          (entry.lineage.relationshipToParent === "subagent" || entry.lineage.sideChat === true) &&
          entry.mayBeLive,
      ),
      (entry) => readAwarenessThread(entry.id),
    );
    for (const child of liveSubagents) {
      if (child !== null) {
        yield* trackSubagentRequest(child.id, child, false);
      }
    }

    const projectById = new Map(projects.map((p) => [p.id, p]));
    const nowMs = DateTime.toEpochMillis(now);
    for (const thread of awarenessSnapshot.threads) {
      if (thread.archivedAt !== null) {
        continue;
      }
      const project = projectById.get(thread.projectId);
      if (!project) {
        continue;
      }
      const subagentWait = yield* currentSubagentRequestFor(thread.id);
      const projected = projectThreadAwarenessV2({
        environmentId,
        project,
        thread,
        pendingSubagentRequest: subagentWait,
      });
      const state =
        projected !== null && !isSnoozedCompletion(thread, projected)
          ? sanitizeActivityState(projected, environmentId, thread.id)
          : null;
      const requestKey =
        subagentWait?.requestId ??
        (thread.pendingRuntimeRequest?.kind !== "auth_refresh"
          ? thread.pendingRuntimeRequest?.id
          : undefined);
      publishedLocalIdentityByThread.set(thread.id, localPublishIdentity(state, requestKey));
      evaluateAlertTransition({
        state,
        environmentId,
        threadId: thread.id,
        ...(requestKey === undefined ? {} : { requestKey }),
        allowAlert: false,
        nowMs,
      });
    }

    const hub = yield* store.getHubConfig.pipe(Effect.orElseSucceed(() => null));
    if (hub?.enabled) {
      yield* ingestLocalSnapshotIntoHub(true);
    }
  });

  const resolveApnsStatus = Effect.fnUntraced(function* () {
    const storedRelay = yield* store.getApnsRelay.pipe(
      Effect.mapError((cause) => new CoordinatorOperationError({ operation: "getState", cause })),
    );
    if (storedRelay !== null) {
      return {
        apnsConfigured: true,
        apnsMode: "relay" as const,
        apnsRelay: { url: storedRelay.config.url, source: "stored" as const },
      };
    }
    if (apnsClient.envRelayUrl !== null) {
      return {
        apnsConfigured: true,
        apnsMode: "relay" as const,
        apnsRelay: { url: apnsClient.envRelayUrl, source: "env" as const },
      };
    }
    if (apnsClient.hasLocalCredentials) {
      return {
        apnsConfigured: true,
        apnsMode: "local" as const,
        apnsRelay: null,
      };
    }
    return {
      apnsConfigured: false,
      apnsMode: "none" as const,
      apnsRelay: null,
    };
  });

  // Public service operations.
  const getState: CoordinatorService["Service"]["getState"] = Effect.gen(function* () {
    const [hub, upstreamConfig, apnsStatus, nowMs] = yield* Effect.all(
      [
        store.getHubConfig.pipe(
          Effect.mapError(
            (cause) => new CoordinatorOperationError({ operation: "getState", cause }),
          ),
        ),
        store.getUpstreamConfig.pipe(
          Effect.mapError(
            (cause) => new CoordinatorOperationError({ operation: "getState", cause }),
          ),
        ),
        resolveApnsStatus(),
        Clock.currentTimeMillis,
      ],
      { concurrency: "unbounded" },
    );

    const role = hub.enabled ? "coordinator" : upstreamConfig !== null ? "member" : "standalone";
    const members: ReadonlyArray<CoordinatorMemberSummary> = hub.members.map((member) => {
      const memberActivities = activitiesByMember.get(member.environmentId);
      let activeThreadCount = 0;
      if (memberActivities) {
        for (const state of memberActivities.values()) {
          if (
            !isExpiredActivityState(state, nowMs) &&
            !isTerminalPhase(state.phase) &&
            state.phase !== "stale"
          ) {
            activeThreadCount += 1;
          }
        }
      }
      return {
        environmentId: member.environmentId,
        label: member.label,
        addedAt: member.addedAt,
        lastSeenAt: member.lastSeenAt,
        activeThreadCount,
      };
    });

    return {
      role,
      apnsConfigured: apnsStatus.apnsConfigured,
      apnsMode: apnsStatus.apnsMode,
      apnsRelay: apnsStatus.apnsRelay,
      members,
      registeredDeviceCount: hub.devices.length,
      upstream:
        upstreamConfig === null
          ? null
          : {
              coordinatorEnvironmentId: upstreamConfig.coordinatorEnvironmentId,
              coordinatorLabel: upstreamConfig.coordinatorLabel,
              coordinatorUrl: upstreamConfig.coordinatorUrl,
              status: upstreamConfig.status,
              lastSyncedAt: upstreamConfig.lastSyncedAt,
              lastError: upstreamConfig.lastError,
            },
    } satisfies CoordinatorStateResponse;
  }).pipe(Effect.withSpan("CoordinatorService.getState"));

  const setRole: CoordinatorService["Service"]["setRole"] = Effect.fn("CoordinatorService.setRole")(
    function* (input) {
      if (input.enabled) {
        const upstreamConfig = yield* store.getUpstreamConfig.pipe(
          Effect.mapError(
            (cause) => new CoordinatorOperationError({ operation: "setRole", cause }),
          ),
        );
        if (upstreamConfig !== null) {
          yield* store.clearUpstream.pipe(
            Effect.mapError(
              (cause) => new CoordinatorOperationError({ operation: "setRole", cause }),
            ),
          );
        }
      }
      yield* store
        .setHubEnabled(input.enabled)
        .pipe(
          Effect.mapError(
            (cause) => new CoordinatorOperationError({ operation: "setRole", cause }),
          ),
        );
      if (input.enabled) {
        yield* ingestLocalSnapshotIntoHub(true);
      }
      return yield* getState;
    },
  );

  const setApnsRelay: CoordinatorService["Service"]["setApnsRelay"] = Effect.fn(
    "CoordinatorService.setApnsRelay",
  )(function* (input) {
    const normalizedUrl = yield* validateAndNormalizeApnsRelayUrl(input.url);
    const token = input.token.trim();
    if (token.length === 0) {
      return yield* new CoordinatorRequestError({ reason: "invalid_apns_relay_token" });
    }

    const request = HttpClientRequest.get(`${normalizedUrl}/v1/auth/check`).pipe(
      HttpClientRequest.bearerToken(token),
    );
    const probe = yield* httpClient.execute(request).pipe(
      Effect.timeout(Duration.millis(outboundTimeoutMs)),
      Effect.map((response) => {
        if (response.status >= 200 && response.status < 300) {
          return { ok: true as const };
        }
        if (response.status === 401 || response.status === 403) {
          return {
            ok: false as const,
            error: "Push relay rejected the setup token.",
          };
        }
        if (response.status === 503) {
          return {
            ok: false as const,
            error: "Push relay APNs credentials are not configured.",
          };
        }
        return {
          ok: false as const,
          error: `Push relay returned HTTP ${response.status}.`,
        };
      }),
      Effect.orElseSucceed(() => ({
        ok: false as const,
        error: "Unable to reach push relay.",
      })),
    );

    if (!probe.ok) {
      const state = yield* getState;
      return {
        ok: false,
        error: probe.error,
        state,
      } satisfies CoordinatorSetApnsRelayResponse;
    }

    const nowIso = DateTime.formatIso(yield* DateTime.now);
    yield* store
      .saveApnsRelay({
        url: normalizedUrl,
        token,
        updatedAt: nowIso,
      })
      .pipe(
        Effect.mapError(
          (cause) => new CoordinatorOperationError({ operation: "setApnsRelay", cause }),
        ),
      );

    const state = yield* getState;
    return {
      ok: true,
      state,
    } satisfies CoordinatorSetApnsRelayResponse;
  });

  const clearApnsRelay: CoordinatorService["Service"]["clearApnsRelay"] = Effect.gen(function* () {
    yield* store.clearApnsRelay.pipe(
      Effect.mapError(
        (cause) => new CoordinatorOperationError({ operation: "clearApnsRelay", cause }),
      ),
    );
    return yield* getState;
  }).pipe(Effect.withSpan("CoordinatorService.clearApnsRelay"));

  const inviteMember: CoordinatorService["Service"]["inviteMember"] = Effect.fn(
    "CoordinatorService.inviteMember",
  )(function* (input) {
    const [hub, localEnvironmentId, now] = yield* Effect.all(
      [
        store.getHubConfig.pipe(
          Effect.mapError(
            (cause) => new CoordinatorOperationError({ operation: "inviteMember", cause }),
          ),
        ),
        serverEnvironment.getEnvironmentId,
        DateTime.now,
      ],
      { concurrency: "unbounded" },
    );
    if (!hub.enabled) {
      return yield* new CoordinatorRequestError({ reason: "hub_not_enabled" });
    }
    if (input.memberEnvironmentId === localEnvironmentId) {
      return yield* new CoordinatorRequestError({ reason: "self_invite_forbidden" });
    }
    const memberToken = NodeCrypto.randomBytes(32).toString("base64url");
    const tokenHash = CoordinatorStore.hashCoordinatorMemberToken(memberToken);
    yield* store
      .upsertMember({
        environmentId: input.memberEnvironmentId,
        label: input.memberLabel,
        tokenHash,
        addedAt: DateTime.formatIso(now),
      })
      .pipe(
        Effect.mapError(
          (cause) => new CoordinatorOperationError({ operation: "inviteMember", cause }),
        ),
      );
    return { memberToken };
  });

  const revokeMember: CoordinatorService["Service"]["revokeMember"] = Effect.fn(
    "CoordinatorService.revokeMember",
  )(function* (memberEnvironmentId) {
    yield* store
      .revokeMember(memberEnvironmentId)
      .pipe(
        Effect.mapError(
          (cause) => new CoordinatorOperationError({ operation: "revokeMember", cause }),
        ),
      );
    activitiesByMember.delete(memberEnvironmentId);
    usageByMember.delete(memberEnvironmentId);
    for (const key of notifiedByThread.keys()) {
      if (key.startsWith(`${memberEnvironmentId}\0`)) {
        notifiedByThread.delete(key);
      }
    }
    yield* deliverHubUpdate({ alertState: null });
    return { ok: true };
  });

  const setUpstream: CoordinatorService["Service"]["setUpstream"] = Effect.fn(
    "CoordinatorService.setUpstream",
  )(function* (input) {
    const localEnvironmentId = yield* serverEnvironment.getEnvironmentId;
    if (input.coordinatorEnvironmentId === localEnvironmentId) {
      return yield* new CoordinatorRequestError({ reason: "self_upstream_forbidden" });
    }
    const normalizedUrl = yield* validateAndNormalizeCoordinatorUrl(input.coordinatorUrl);

    const hub = yield* store.getHubConfig.pipe(
      Effect.mapError(
        (cause) => new CoordinatorOperationError({ operation: "setUpstream", cause }),
      ),
    );
    if (hub.enabled) {
      yield* store
        .setHubEnabled(false)
        .pipe(
          Effect.mapError(
            (cause) => new CoordinatorOperationError({ operation: "setUpstream", cause }),
          ),
        );
    }

    const snapshot = yield* collectLocalSnapshot(false).pipe(
      Effect.mapError(
        (cause) => new CoordinatorOperationError({ operation: "setUpstream", cause }),
      ),
    );
    const syncResult = yield* postUpstreamSync({
      coordinatorUrl: normalizedUrl,
      memberToken: input.memberToken,
      payload: {
        activities: snapshot.activities,
        providers: snapshot.providers,
        ...(snapshot.usageLimitSources.length > 0
          ? { usageLimitSources: snapshot.usageLimitSources }
          : {}),
      },
    });

    const nowIso = DateTime.formatIso(snapshot.now);
    yield* store
      .saveUpstream({
        coordinatorEnvironmentId: input.coordinatorEnvironmentId,
        coordinatorLabel: input.coordinatorLabel,
        coordinatorUrl: normalizedUrl,
        memberToken: input.memberToken,
        status: syncResult.status,
        lastSyncedAt: syncResult.ok ? nowIso : null,
        lastError: syncResult.error ?? null,
      })
      .pipe(
        Effect.mapError(
          (cause) => new CoordinatorOperationError({ operation: "setUpstream", cause }),
        ),
      );

    return {
      ok: syncResult.ok,
      status: syncResult.status,
      ...(syncResult.error === undefined ? {} : { error: syncResult.error }),
    } satisfies CoordinatorSetUpstreamResponse;
  });

  const clearUpstream: CoordinatorService["Service"]["clearUpstream"] = store.clearUpstream.pipe(
    Effect.mapError(
      (cause) => new CoordinatorOperationError({ operation: "clearUpstream", cause }),
    ),
    Effect.as({ ok: true }),
    Effect.withSpan("CoordinatorService.clearUpstream"),
  );

  const registerDevice: CoordinatorService["Service"]["registerDevice"] = Effect.fn(
    "CoordinatorService.registerDevice",
  )(function* (input) {
    const nowIso = DateTime.formatIso(yield* DateTime.now);
    yield* store
      .upsertDevice({ ...input, updatedAt: nowIso })
      .pipe(
        Effect.mapError(
          (cause) => new CoordinatorOperationError({ operation: "registerDevice", cause }),
        ),
      );
    const apnsStatus = yield* resolveApnsStatus();
    return {
      ok: true,
      configured: apnsStatus.apnsConfigured,
    };
  });

  const unregisterDevice: CoordinatorService["Service"]["unregisterDevice"] = Effect.fn(
    "CoordinatorService.unregisterDevice",
  )(function* (deviceId) {
    yield* store
      .removeDevice(deviceId)
      .pipe(
        Effect.mapError(
          (cause) => new CoordinatorOperationError({ operation: "unregisterDevice", cause }),
        ),
      );
    return { ok: true };
  });

  const registerLiveActivity: CoordinatorService["Service"]["registerLiveActivity"] = Effect.fn(
    "CoordinatorService.registerLiveActivity",
  )(function* (input) {
    const nowIso = DateTime.formatIso(yield* DateTime.now);
    yield* store
      .registerLiveActivity({
        ...input,
        defaultBundleId: apnsClient.defaultBundleId,
        updatedAt: nowIso,
      })
      .pipe(
        Effect.mapError(
          (cause) => new CoordinatorOperationError({ operation: "registerLiveActivity", cause }),
        ),
      );

    if (input.activityPushToken !== null) {
      yield* deliverHubUpdate({
        alertState: null,
        targetDeviceId: input.deviceId,
        replay: true,
      });
    }

    const apnsStatus = yield* resolveApnsStatus();
    return {
      ok: true,
      configured: apnsStatus.apnsConfigured,
    };
  });

  const getWidgetSnapshot: CoordinatorService["Service"]["getWidgetSnapshot"] = Effect.fn(
    "CoordinatorService.getWidgetSnapshot",
  )(function* (input) {
    const [localSnapshot, hub] = yield* Effect.all(
      [
        collectLocalSnapshot(input.refreshLimits === true).pipe(
          Effect.mapError(
            (cause) => new CoordinatorOperationError({ operation: "getWidgetSnapshot", cause }),
          ),
        ),
        store.getHubConfig.pipe(
          Effect.mapError(
            (cause) => new CoordinatorOperationError({ operation: "getWidgetSnapshot", cause }),
          ),
        ),
      ],
      { concurrency: "unbounded" },
    );

    const nowMs = DateTime.toEpochMillis(localSnapshot.now);
    const localEnvId = localSnapshot.descriptor.environmentId;

    const mergedActivities: Array<RelayAgentActivityState> = [...localSnapshot.activities];
    for (const [envId, memberMap] of activitiesByMember.entries()) {
      if (envId === localEnvId) {
        continue;
      }
      for (const state of memberMap.values()) {
        if (!isExpiredActivityState(state, nowMs)) {
          mergedActivities.push(state);
        }
      }
    }
    mergedActivities.sort(
      (a, b) =>
        agentAwarenessPhasePriority(a.phase) - agentAwarenessPhasePriority(b.phase) ||
        b.updatedAt.localeCompare(a.updatedAt),
    );

    const memberProviderLists: Array<ReadonlyArray<ServerProvider>> = [localSnapshot.providers];
    const memberSourceLists: Array<ReadonlyArray<UsageLimitSourceSnapshot>> = [
      localSnapshot.usageLimitSources,
    ];
    for (const [envId, usage] of usageByMember.entries()) {
      if (envId === localEnvId) {
        continue;
      }
      memberProviderLists.push(usage.providers);
      memberSourceLists.push(usage.usageLimitSources);
    }

    const mergedProviders = mergeProviders(memberProviderLists);
    const mergedSources = mergeUsageLimitSources(memberSourceLists);

    return {
      coordinatorEnvironmentId: localEnvId,
      coordinatorLabel: localSnapshot.descriptor.label,
      activities: mergedActivities,
      providers: mergedProviders,
      ...(mergedSources.length > 0 ? { usageLimitSources: mergedSources } : {}),
      members: hub.members.map((member) => ({
        environmentId: member.environmentId,
        label: member.label,
        lastSeenAt: member.lastSeenAt,
      })),
      checkedAt: DateTime.formatIso(localSnapshot.now),
    } satisfies CoordinatorWidgetSnapshot;
  });

  const authenticateMemberBearer: CoordinatorService["Service"]["authenticateMemberBearer"] =
    Effect.fn("CoordinatorService.authenticateMemberBearer")(function* (authorizationHeader) {
      const token = parseBearerToken(authorizationHeader);
      if (token === null) {
        return yield* new CoordinatorMemberAuthError({
          kind: "unauthorized",
          reason: "missing_bearer_token",
        });
      }
      const lookup = yield* store
        .findMemberByToken(token)
        .pipe(
          Effect.mapError(
            (cause) =>
              new CoordinatorOperationError({ operation: "authenticateMemberBearer", cause }),
          ),
        );
      if (!lookup.hubEnabled) {
        return yield* new CoordinatorMemberAuthError({
          kind: "forbidden",
          reason: "coordinator_disabled",
        });
      }
      if (lookup.member === null) {
        return yield* new CoordinatorMemberAuthError({
          kind: "unauthorized",
          reason: "invalid_member_token",
        });
      }
      return lookup.member.environmentId;
    });

  const ingestMemberActivity: CoordinatorService["Service"]["ingestMemberActivity"] = Effect.fn(
    "CoordinatorService.ingestMemberActivity",
  )(function* (memberEnvironmentId, input) {
    const nowIso = DateTime.formatIso(yield* DateTime.now);
    yield* store
      .touchMemberLastSeen(memberEnvironmentId, nowIso)
      .pipe(
        Effect.mapError(
          (cause) => new CoordinatorOperationError({ operation: "ingestMemberActivity", cause }),
        ),
      );
    yield* ingestActivityInternal({
      environmentId: memberEnvironmentId,
      threadId: input.threadId,
      state: input.state,
      ...(input.requestKey === undefined ? {} : { requestKey: input.requestKey }),
      allowAlert: true,
    });
    return { ok: true };
  });

  const syncMemberState: CoordinatorService["Service"]["syncMemberState"] = Effect.fn(
    "CoordinatorService.syncMemberState",
  )(function* (memberEnvironmentId, input) {
    const now = yield* DateTime.now;
    const nowMs = DateTime.toEpochMillis(now);
    const nowIso = DateTime.formatIso(now);

    yield* store
      .touchMemberLastSeen(memberEnvironmentId, nowIso)
      .pipe(
        Effect.mapError(
          (cause) => new CoordinatorOperationError({ operation: "syncMemberState", cause }),
        ),
      );

    // Filter strictly to the authenticated member's environmentId so a member cannot spoof others.
    const nextMap = new Map<ThreadId, RelayAgentActivityState>();
    for (const raw of input.activities) {
      if (raw.environmentId !== memberEnvironmentId) {
        continue;
      }
      const sanitized = sanitizeActivityState(raw, memberEnvironmentId, raw.threadId);
      if (!isExpiredActivityState(sanitized, nowMs)) {
        nextMap.set(sanitized.threadId, sanitized);
      }
    }

    const previousMap = activitiesByMember.get(memberEnvironmentId);
    if (nextMap.size > 0) {
      activitiesByMember.set(memberEnvironmentId, nextMap);
    } else {
      activitiesByMember.delete(memberEnvironmentId);
    }

    // Clear notification phase for threads no longer present in the member's sync.
    if (previousMap) {
      for (const oldThreadId of previousMap.keys()) {
        if (!nextMap.has(oldThreadId)) {
          evaluateAlertTransition({
            state: null,
            environmentId: memberEnvironmentId,
            threadId: oldThreadId,
            allowAlert: false,
            nowMs,
          });
        }
      }
    }

    // Record current attention/terminal keys without re-buzzing already-notified keys.
    for (const [threadId, state] of nextMap.entries()) {
      evaluateAlertTransition({
        state,
        environmentId: memberEnvironmentId,
        threadId,
        allowAlert: false,
        nowMs,
      });
    }

    if (input.providers !== undefined || input.usageLimitSources !== undefined) {
      const existingUsage = usageByMember.get(memberEnvironmentId);
      usageByMember.set(memberEnvironmentId, {
        providers:
          input.providers !== undefined
            ? input.providers.map(compactProviderForWidget)
            : (existingUsage?.providers ?? []),
        usageLimitSources:
          input.usageLimitSources !== undefined
            ? input.usageLimitSources
            : (existingUsage?.usageLimitSources ?? []),
      });
    }

    yield* deliverHubUpdate({ alertState: null });
    return { ok: true };
  });

  const ingestMemberUsage: CoordinatorService["Service"]["ingestMemberUsage"] = Effect.fn(
    "CoordinatorService.ingestMemberUsage",
  )(function* (memberEnvironmentId, input) {
    const nowIso = DateTime.formatIso(yield* DateTime.now);
    yield* store
      .touchMemberLastSeen(memberEnvironmentId, nowIso)
      .pipe(
        Effect.mapError(
          (cause) => new CoordinatorOperationError({ operation: "ingestMemberUsage", cause }),
        ),
      );
    const existing = usageByMember.get(memberEnvironmentId);
    usageByMember.set(memberEnvironmentId, {
      providers: input.providers.map(compactProviderForWidget),
      usageLimitSources: input.usageLimitSources ?? existing?.usageLimitSources ?? [],
    });
    return { ok: true };
  });

  const start: CoordinatorService["Service"]["start"] = Effect.fn("CoordinatorService.start")(
    function* () {
      yield* baselineLocalThreads().pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Coordinator startup baseline failed", {
            cause: Cause.pretty(cause),
          }),
        ),
      );

      // Watch local domain events.
      const isForegroundItem = makeForegroundWorkTracker();
      yield* forkParked(
        Stream.runForEach(threadManagement.streamReactorEvents("withTurnItems"), (event) => {
          if (!shouldWatchCoordinatorEvent(event, isForegroundItem(event))) {
            return Effect.void;
          }
          return enqueueLocalThread(event.threadId);
        }),
      );

      // Hub 60s expiry & idle Live Activity sweep.
      yield* forkParked(
        Effect.sleep(Duration.millis(sweepIntervalMs)).pipe(
          Effect.andThen(
            sweepHubOnce().pipe(
              Effect.catchCause((cause) =>
                Cause.hasInterruptsOnly(cause)
                  ? Effect.void
                  : Effect.logWarning("Coordinator hub sweep failed", {
                      cause: Cause.pretty(cause),
                    }),
              ),
            ),
          ),
          Effect.forever,
        ),
      );

      // Initial + periodic member sync to upstream coordinator.
      yield* forkParked(
        syncLocalToUpstream().pipe(
          Effect.catchCause((cause) =>
            Cause.hasInterruptsOnly(cause)
              ? Effect.void
              : Effect.logWarning("Coordinator initial member sync failed", {
                  cause: Cause.pretty(cause),
                }),
          ),
          Effect.andThen(
            Effect.sleep(Duration.millis(memberSyncIntervalMs)).pipe(
              Effect.andThen(
                syncLocalToUpstream().pipe(
                  Effect.catchCause((cause) =>
                    Cause.hasInterruptsOnly(cause)
                      ? Effect.void
                      : Effect.logWarning("Coordinator periodic member sync failed", {
                          cause: Cause.pretty(cause),
                        }),
                  ),
                ),
              ),
              Effect.forever,
            ),
          ),
        ),
      );
    },
  );

  return CoordinatorService.of({
    start,
    drain: worker.drain,
    getState,
    setRole,
    setApnsRelay,
    clearApnsRelay,
    inviteMember,
    revokeMember,
    setUpstream,
    clearUpstream,
    registerDevice,
    unregisterDevice,
    registerLiveActivity,
    getWidgetSnapshot,
    authenticateMemberBearer,
    ingestMemberActivity,
    syncMemberState,
    ingestMemberUsage,
  });
});

export const layer = Layer.effect(CoordinatorService, makeWithOptions());
