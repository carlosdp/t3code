import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  CoordinatorDeviceRegistrationRequest,
  CoordinatorDeviceRegistrationResponse,
  CoordinatorInviteMemberRequest,
  CoordinatorInviteMemberResponse,
  CoordinatorLiveActivityRegistrationRequest,
  CoordinatorOkResponse,
  CoordinatorSetApnsRelayRequest,
  CoordinatorSetApnsRelayResponse,
  CoordinatorSetRoleRequest,
  CoordinatorSetUpstreamRequest,
  CoordinatorSetUpstreamResponse,
  type CoordinatorSpaceExcerptRequest,
  CoordinatorSpaceExcerptResponse,
  type CoordinatorSpaceSummaryRequest,
  CoordinatorSpaceSummaryResponse,
  CoordinatorStateResponse,
  CoordinatorWidgetSnapshot,
} from "@t3tools/contracts/environmentHttp";
import * as Effect from "effect/Effect";
import type * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SubscriptionRef from "effect/SubscriptionRef";

import * as EnvironmentSupervisor from "../connection/supervisor.ts";
import { executeConnectedEnvironmentHttpRequest } from "./environmentHttpAuth.ts";

const COORDINATOR_REQUEST_TIMEOUT_MS = 10_000;

const decodeCoordinatorState = Schema.decodeUnknownEffect(CoordinatorStateResponse);
const decodeCoordinatorSetApnsRelay = Schema.decodeUnknownEffect(CoordinatorSetApnsRelayResponse);
const decodeCoordinatorInvite = Schema.decodeUnknownEffect(CoordinatorInviteMemberResponse);
const decodeCoordinatorSetUpstream = Schema.decodeUnknownEffect(CoordinatorSetUpstreamResponse);
const decodeCoordinatorDeviceRegistration = Schema.decodeUnknownEffect(
  CoordinatorDeviceRegistrationResponse,
);
const decodeCoordinatorOk = Schema.decodeUnknownEffect(CoordinatorOkResponse);
const decodeCoordinatorWidgetSnapshot = Schema.decodeUnknownEffect(CoordinatorWidgetSnapshot);

export class CoordinatorHttpError extends Schema.TaggedError<CoordinatorHttpError>()(
  "CoordinatorHttpError",
  {
    operation: Schema.Literals([
      "state",
      "setRole",
      "setApnsRelay",
      "clearApnsRelay",
      "inviteMember",
      "revokeMember",
      "setUpstream",
      "clearUpstream",
      "registerDevice",
      "unregisterDevice",
      "registerLiveActivity",
      "spaceExcerpt",
      "spaceSummary",
      "widgetSnapshot",
    ]),
    status: Schema.NullOr(Schema.Number),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    if (this.status !== null) {
      return `Coordinator ${this.operation} returned HTTP ${this.status}.`;
    }
    const detail =
      this.cause instanceof Error && this.cause.message.trim().length > 0
        ? this.cause.message.trim()
        : null;
    return detail !== null
      ? `Coordinator ${this.operation} request failed: ${detail}`
      : `Coordinator ${this.operation} request failed.`;
  }
}

export function isLoopbackUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
    return (
      host === "localhost" ||
      host === "::1" ||
      host === "0.0.0.0" ||
      host === "127.0.0.1" ||
      host.startsWith("127.")
    );
  } catch {
    return true;
  }
}

export interface CoordinatorCandidateRoute {
  readonly httpBaseUrl: string;
  readonly network?: string;
  readonly learned?: boolean;
}

function routeRank(route: CoordinatorCandidateRoute): number {
  const isTailscale = route.network === "tailscale";
  const isLearned = route.learned === true;
  if (!isLearned && isTailscale) return 0;
  if (!isLearned) return 1;
  if (isTailscale) return 2;
  return 3;
}

/** Picks the best non-loopback HTTP base URL for another machine on the tailnet to reach a Coordinator. */
export function selectShareableCoordinatorUrl(
  routes: ReadonlyArray<CoordinatorCandidateRoute>,
): string | null {
  const eligible = routes.filter(
    (route) => route.httpBaseUrl.trim().length > 0 && !isLoopbackUrl(route.httpBaseUrl),
  );
  if (eligible.length === 0) return null;
  eligible.sort((a, b) => routeRank(a) - routeRank(b));
  return eligible[0]!.httpBaseUrl.replace(/\/+$/, "");
}

const decodeResponseJson = <A>(
  operation: CoordinatorHttpError["operation"],
  response: HttpClientResponse.HttpClientResponse,
  decode: (value: unknown) => Effect.Effect<A, Schema.SchemaError>,
) =>
  response.json.pipe(
    Effect.flatMap(decode),
    Effect.mapError(
      (cause) =>
        new CoordinatorHttpError({
          operation,
          status: response.status,
          cause,
        }),
    ),
  );

export const fetchCoordinatorState = Effect.fn("coordinatorHttp.fetchState")(function* () {
  const supervisor = yield* EnvironmentSupervisor.EnvironmentSupervisor;
  if (Option.isNone(yield* SubscriptionRef.get(supervisor.prepared))) {
    return { kind: "disconnected" } as const;
  }
  const response = yield* executeConnectedEnvironmentHttpRequest<
    "coordinator",
    HttpClientResponse.HttpClientResponse,
    unknown,
    never
  >({
    group: "coordinator",
    method: "GET",
    url: (urls) => urls.state(),
    timeoutMs: COORDINATOR_REQUEST_TIMEOUT_MS,
    requestInit: { redirect: "error" },
    isUnauthorizedResponse: (res) => res.status === 401,
    request: ({ client, headers }) => client.state({ headers, responseMode: "response-only" }),
  }).pipe(
    Effect.mapError(
      (cause) => new CoordinatorHttpError({ operation: "state", status: null, cause }),
    ),
  );
  if (response.status === 404) return { kind: "unsupported" } as const;
  if (response.status !== 200) {
    return yield* new CoordinatorHttpError({ operation: "state", status: response.status });
  }
  const state = yield* decodeResponseJson("state", response, decodeCoordinatorState);
  return { kind: "ok", state } as const;
});

export const setCoordinatorRole = Effect.fn("coordinatorHttp.setRole")(function* (
  payload: CoordinatorSetRoleRequest,
) {
  const supervisor = yield* EnvironmentSupervisor.EnvironmentSupervisor;
  if (Option.isNone(yield* SubscriptionRef.get(supervisor.prepared))) {
    return { kind: "disconnected" } as const;
  }
  const response = yield* executeConnectedEnvironmentHttpRequest<
    "coordinator",
    HttpClientResponse.HttpClientResponse,
    unknown,
    never
  >({
    group: "coordinator",
    method: "PUT",
    url: (urls) => urls.setRole(),
    timeoutMs: COORDINATOR_REQUEST_TIMEOUT_MS,
    requestInit: { redirect: "error" },
    isUnauthorizedResponse: (res) => res.status === 401,
    request: ({ client, headers }) =>
      client.setRole({ headers, payload, responseMode: "response-only" }),
  }).pipe(
    Effect.mapError(
      (cause) => new CoordinatorHttpError({ operation: "setRole", status: null, cause }),
    ),
  );
  if (response.status === 404) return { kind: "unsupported" } as const;
  if (response.status !== 200) {
    return yield* new CoordinatorHttpError({ operation: "setRole", status: response.status });
  }
  const state = yield* decodeResponseJson("setRole", response, decodeCoordinatorState);
  return { kind: "ok", state } as const;
});

export const setCoordinatorApnsRelay = Effect.fn("coordinatorHttp.setApnsRelay")(function* (
  payload: CoordinatorSetApnsRelayRequest,
) {
  const supervisor = yield* EnvironmentSupervisor.EnvironmentSupervisor;
  if (Option.isNone(yield* SubscriptionRef.get(supervisor.prepared))) {
    return { kind: "disconnected" } as const;
  }
  const response = yield* executeConnectedEnvironmentHttpRequest<
    "coordinator",
    HttpClientResponse.HttpClientResponse,
    unknown,
    never
  >({
    group: "coordinator",
    method: "PUT",
    url: (urls) => urls.setApnsRelay(),
    timeoutMs: COORDINATOR_REQUEST_TIMEOUT_MS,
    requestInit: { redirect: "error" },
    isUnauthorizedResponse: (res) => res.status === 401,
    request: ({ client, headers }) =>
      client.setApnsRelay({ headers, payload, responseMode: "response-only" }),
  }).pipe(
    Effect.mapError(
      (cause) => new CoordinatorHttpError({ operation: "setApnsRelay", status: null, cause }),
    ),
  );
  if (response.status === 404) return { kind: "unsupported" } as const;
  if (response.status !== 200) {
    return yield* new CoordinatorHttpError({
      operation: "setApnsRelay",
      status: response.status,
    });
  }
  const result = yield* decodeResponseJson("setApnsRelay", response, decodeCoordinatorSetApnsRelay);
  return { kind: "ok", result } as const;
});

export const clearCoordinatorApnsRelay = Effect.fn("coordinatorHttp.clearApnsRelay")(function* () {
  const supervisor = yield* EnvironmentSupervisor.EnvironmentSupervisor;
  if (Option.isNone(yield* SubscriptionRef.get(supervisor.prepared))) {
    return { kind: "disconnected" } as const;
  }
  const response = yield* executeConnectedEnvironmentHttpRequest<
    "coordinator",
    HttpClientResponse.HttpClientResponse,
    unknown,
    never
  >({
    group: "coordinator",
    method: "DELETE",
    url: (urls) => urls.clearApnsRelay(),
    timeoutMs: COORDINATOR_REQUEST_TIMEOUT_MS,
    requestInit: { redirect: "error" },
    isUnauthorizedResponse: (res) => res.status === 401,
    request: ({ client, headers }) =>
      client.clearApnsRelay({ headers, responseMode: "response-only" }),
  }).pipe(
    Effect.mapError(
      (cause) => new CoordinatorHttpError({ operation: "clearApnsRelay", status: null, cause }),
    ),
  );
  if (response.status === 404) return { kind: "unsupported" } as const;
  if (response.status !== 200) {
    return yield* new CoordinatorHttpError({
      operation: "clearApnsRelay",
      status: response.status,
    });
  }
  const state = yield* decodeResponseJson("clearApnsRelay", response, decodeCoordinatorState);
  return { kind: "ok", state } as const;
});

export const inviteCoordinatorMember = Effect.fn("coordinatorHttp.inviteMember")(function* (
  payload: CoordinatorInviteMemberRequest,
) {
  const supervisor = yield* EnvironmentSupervisor.EnvironmentSupervisor;
  if (Option.isNone(yield* SubscriptionRef.get(supervisor.prepared))) {
    return { kind: "disconnected" } as const;
  }
  const response = yield* executeConnectedEnvironmentHttpRequest<
    "coordinator",
    HttpClientResponse.HttpClientResponse,
    unknown,
    never
  >({
    group: "coordinator",
    method: "POST",
    url: (urls) => urls.inviteMember(),
    timeoutMs: COORDINATOR_REQUEST_TIMEOUT_MS,
    requestInit: { redirect: "error" },
    isUnauthorizedResponse: (res) => res.status === 401,
    request: ({ client, headers }) =>
      client.inviteMember({ headers, payload, responseMode: "response-only" }),
  }).pipe(
    Effect.mapError(
      (cause) => new CoordinatorHttpError({ operation: "inviteMember", status: null, cause }),
    ),
  );
  if (response.status === 404) return { kind: "unsupported" } as const;
  if (response.status !== 200) {
    return yield* new CoordinatorHttpError({ operation: "inviteMember", status: response.status });
  }
  const invite = yield* decodeResponseJson("inviteMember", response, decodeCoordinatorInvite);
  return { kind: "ok", memberToken: invite.memberToken } as const;
});

export const revokeCoordinatorMember = Effect.fn("coordinatorHttp.revokeMember")(function* (
  memberEnvironmentId: EnvironmentId,
) {
  const supervisor = yield* EnvironmentSupervisor.EnvironmentSupervisor;
  if (Option.isNone(yield* SubscriptionRef.get(supervisor.prepared))) {
    return { kind: "disconnected" } as const;
  }
  const response = yield* executeConnectedEnvironmentHttpRequest<
    "coordinator",
    HttpClientResponse.HttpClientResponse,
    unknown,
    never
  >({
    group: "coordinator",
    method: "DELETE",
    url: (urls) => urls.revokeMember({ params: { memberEnvironmentId } }),
    timeoutMs: COORDINATOR_REQUEST_TIMEOUT_MS,
    requestInit: { redirect: "error" },
    isUnauthorizedResponse: (res) => res.status === 401,
    request: ({ client, headers }) =>
      client.revokeMember({
        headers,
        params: { memberEnvironmentId },
        responseMode: "response-only",
      }),
  }).pipe(
    Effect.mapError(
      (cause) => new CoordinatorHttpError({ operation: "revokeMember", status: null, cause }),
    ),
  );
  if (response.status === 404) return { kind: "unsupported" } as const;
  if (response.status !== 200) {
    return yield* new CoordinatorHttpError({ operation: "revokeMember", status: response.status });
  }
  yield* decodeResponseJson("revokeMember", response, decodeCoordinatorOk);
  return { kind: "ok" } as const;
});

export const setCoordinatorUpstream = Effect.fn("coordinatorHttp.setUpstream")(function* (
  payload: CoordinatorSetUpstreamRequest,
) {
  const supervisor = yield* EnvironmentSupervisor.EnvironmentSupervisor;
  if (Option.isNone(yield* SubscriptionRef.get(supervisor.prepared))) {
    return { kind: "disconnected" } as const;
  }
  const response = yield* executeConnectedEnvironmentHttpRequest<
    "coordinator",
    HttpClientResponse.HttpClientResponse,
    unknown,
    never
  >({
    group: "coordinator",
    method: "PUT",
    url: (urls) => urls.setUpstream(),
    timeoutMs: COORDINATOR_REQUEST_TIMEOUT_MS,
    requestInit: { redirect: "error" },
    isUnauthorizedResponse: (res) => res.status === 401,
    request: ({ client, headers }) =>
      client.setUpstream({ headers, payload, responseMode: "response-only" }),
  }).pipe(
    Effect.mapError(
      (cause) => new CoordinatorHttpError({ operation: "setUpstream", status: null, cause }),
    ),
  );
  if (response.status === 404) return { kind: "unsupported" } as const;
  if (response.status !== 200) {
    return yield* new CoordinatorHttpError({ operation: "setUpstream", status: response.status });
  }
  const result = yield* decodeResponseJson("setUpstream", response, decodeCoordinatorSetUpstream);
  return { kind: "ok", result } as const;
});

export const clearCoordinatorUpstream = Effect.fn("coordinatorHttp.clearUpstream")(function* () {
  const supervisor = yield* EnvironmentSupervisor.EnvironmentSupervisor;
  if (Option.isNone(yield* SubscriptionRef.get(supervisor.prepared))) {
    return { kind: "disconnected" } as const;
  }
  const response = yield* executeConnectedEnvironmentHttpRequest<
    "coordinator",
    HttpClientResponse.HttpClientResponse,
    unknown,
    never
  >({
    group: "coordinator",
    method: "DELETE",
    url: (urls) => urls.clearUpstream(),
    timeoutMs: COORDINATOR_REQUEST_TIMEOUT_MS,
    requestInit: { redirect: "error" },
    isUnauthorizedResponse: (res) => res.status === 401,
    request: ({ client, headers }) =>
      client.clearUpstream({ headers, responseMode: "response-only" }),
  }).pipe(
    Effect.mapError(
      (cause) => new CoordinatorHttpError({ operation: "clearUpstream", status: null, cause }),
    ),
  );
  if (response.status === 404) return { kind: "unsupported" } as const;
  if (response.status !== 200) {
    return yield* new CoordinatorHttpError({ operation: "clearUpstream", status: response.status });
  }
  yield* decodeResponseJson("clearUpstream", response, decodeCoordinatorOk);
  return { kind: "ok" } as const;
});

export const registerCoordinatorDevice = Effect.fn("coordinatorHttp.registerDevice")(function* (
  payload: CoordinatorDeviceRegistrationRequest,
) {
  const supervisor = yield* EnvironmentSupervisor.EnvironmentSupervisor;
  if (Option.isNone(yield* SubscriptionRef.get(supervisor.prepared))) {
    return { kind: "disconnected" } as const;
  }
  const response = yield* executeConnectedEnvironmentHttpRequest<
    "coordinator",
    HttpClientResponse.HttpClientResponse,
    unknown,
    never
  >({
    group: "coordinator",
    method: "PUT",
    url: (urls) => urls.registerDevice(),
    timeoutMs: COORDINATOR_REQUEST_TIMEOUT_MS,
    requestInit: { redirect: "error" },
    isUnauthorizedResponse: (res) => res.status === 401,
    request: ({ client, headers }) =>
      client.registerDevice({ headers, payload, responseMode: "response-only" }),
  }).pipe(
    Effect.mapError(
      (cause) => new CoordinatorHttpError({ operation: "registerDevice", status: null, cause }),
    ),
  );
  if (response.status === 404) return { kind: "unsupported" } as const;
  if (response.status !== 200) {
    return yield* new CoordinatorHttpError({
      operation: "registerDevice",
      status: response.status,
    });
  }
  const decoded = yield* decodeResponseJson(
    "registerDevice",
    response,
    decodeCoordinatorDeviceRegistration,
  );
  return { kind: "registered", configured: decoded.configured } as const;
});

export const unregisterCoordinatorDevice = Effect.fn("coordinatorHttp.unregisterDevice")(function* (
  deviceId: string,
) {
  const supervisor = yield* EnvironmentSupervisor.EnvironmentSupervisor;
  if (Option.isNone(yield* SubscriptionRef.get(supervisor.prepared))) {
    return { kind: "disconnected" } as const;
  }
  const response = yield* executeConnectedEnvironmentHttpRequest<
    "coordinator",
    HttpClientResponse.HttpClientResponse,
    unknown,
    never
  >({
    group: "coordinator",
    method: "DELETE",
    url: (urls) => urls.unregisterDevice({ params: { deviceId } }),
    timeoutMs: COORDINATOR_REQUEST_TIMEOUT_MS,
    requestInit: { redirect: "error" },
    isUnauthorizedResponse: (res) => res.status === 401,
    request: ({ client, headers }) =>
      client.unregisterDevice({ headers, params: { deviceId }, responseMode: "response-only" }),
  }).pipe(
    Effect.mapError(
      (cause) => new CoordinatorHttpError({ operation: "unregisterDevice", status: null, cause }),
    ),
  );
  if (response.status === 404) return { kind: "unsupported" } as const;
  if (response.status !== 200) {
    return yield* new CoordinatorHttpError({
      operation: "unregisterDevice",
      status: response.status,
    });
  }
  yield* decodeResponseJson("unregisterDevice", response, decodeCoordinatorOk);
  return { kind: "unregistered" } as const;
});

export const registerCoordinatorLiveActivity = Effect.fn("coordinatorHttp.registerLiveActivity")(
  function* (payload: CoordinatorLiveActivityRegistrationRequest) {
    const supervisor = yield* EnvironmentSupervisor.EnvironmentSupervisor;
    if (Option.isNone(yield* SubscriptionRef.get(supervisor.prepared))) {
      return { kind: "disconnected" } as const;
    }
    const response = yield* executeConnectedEnvironmentHttpRequest<
      "coordinator",
      HttpClientResponse.HttpClientResponse,
      unknown,
      never
    >({
      group: "coordinator",
      method: "PUT",
      url: (urls) => urls.registerLiveActivity(),
      timeoutMs: COORDINATOR_REQUEST_TIMEOUT_MS,
      requestInit: { redirect: "error" },
      isUnauthorizedResponse: (res) => res.status === 401,
      request: ({ client, headers }) =>
        client.registerLiveActivity({ headers, payload, responseMode: "response-only" }),
    }).pipe(
      Effect.mapError(
        (cause) =>
          new CoordinatorHttpError({ operation: "registerLiveActivity", status: null, cause }),
      ),
    );
    if (response.status === 404) return { kind: "unsupported" } as const;
    if (response.status !== 200) {
      return yield* new CoordinatorHttpError({
        operation: "registerLiveActivity",
        status: response.status,
      });
    }
    const decoded = yield* decodeResponseJson(
      "registerLiveActivity",
      response,
      decodeCoordinatorDeviceRegistration,
    );
    return { kind: "registered", configured: decoded.configured } as const;
  },
);

export const fetchCoordinatorWidgetSnapshot = Effect.fn("coordinatorHttp.widgetSnapshot")(
  function* (options?: { readonly refreshLimits?: boolean }) {
    const supervisor = yield* EnvironmentSupervisor.EnvironmentSupervisor;
    if (Option.isNone(yield* SubscriptionRef.get(supervisor.prepared))) {
      return { kind: "disconnected" } as const;
    }
    const query = options?.refreshLimits === true ? { refreshLimits: "1" } : {};
    const response = yield* executeConnectedEnvironmentHttpRequest<
      "coordinator",
      HttpClientResponse.HttpClientResponse,
      unknown,
      never
    >({
      group: "coordinator",
      method: "GET",
      url: (urls) => urls.widgetSnapshot({ query }),
      timeoutMs: COORDINATOR_REQUEST_TIMEOUT_MS,
      requestInit: { redirect: "error" },
      isUnauthorizedResponse: (res) => res.status === 401,
      request: ({ client, headers }) =>
        client.widgetSnapshot({ headers, query, responseMode: "response-only" }),
    }).pipe(
      Effect.mapError(
        (cause) => new CoordinatorHttpError({ operation: "widgetSnapshot", status: null, cause }),
      ),
    );
    if (response.status === 404) return { kind: "unsupported" } as const;
    if (response.status !== 200) {
      return yield* new CoordinatorHttpError({
        operation: "widgetSnapshot",
        status: response.status,
      });
    }
    const snapshot = yield* decodeResponseJson(
      "widgetSnapshot",
      response,
      decodeCoordinatorWidgetSnapshot,
    );
    return { kind: "ok", snapshot } as const;
  },
);

const decodeExcerpt = Schema.decodeUnknownEffect(CoordinatorSpaceExcerptResponse);
const decodeSummary = Schema.decodeUnknownEffect(CoordinatorSpaceSummaryResponse);

export const fetchCoordinatorSpaceText = Effect.fn("coordinatorHttp.spaceText")(function* (
  input:
    | { readonly operation: "spaceExcerpt"; readonly payload: CoordinatorSpaceExcerptRequest }
    | { readonly operation: "spaceSummary"; readonly payload: CoordinatorSpaceSummaryRequest },
) {
  const supervisor = yield* EnvironmentSupervisor.EnvironmentSupervisor;
  if (Option.isNone(yield* SubscriptionRef.get(supervisor.prepared))) return null;
  const { operation } = input;
  const response = yield* executeConnectedEnvironmentHttpRequest<
    "coordinator",
    HttpClientResponse.HttpClientResponse,
    unknown,
    never
  >({
    group: "coordinator",
    method: "POST",
    url: (urls) => urls[operation](),
    timeoutMs: operation === "spaceSummary" ? 25_000 : COORDINATOR_REQUEST_TIMEOUT_MS,
    requestInit: { redirect: "error" },
    isUnauthorizedResponse: (res) => res.status === 401,
    request: ({ client, headers }) =>
      input.operation === "spaceExcerpt"
        ? client.spaceExcerpt({ headers, payload: input.payload, responseMode: "response-only" })
        : client.spaceSummary({ headers, payload: input.payload, responseMode: "response-only" }),
  }).pipe(Effect.mapError((cause) => new CoordinatorHttpError({ operation, status: null, cause })));
  if (response.status === 404) return null;
  if (response.status !== 200)
    return yield* new CoordinatorHttpError({ operation, status: response.status });
  return yield* decodeResponseJson(
    operation,
    response,
    operation === "spaceExcerpt" ? decodeExcerpt : decodeSummary,
  );
});
