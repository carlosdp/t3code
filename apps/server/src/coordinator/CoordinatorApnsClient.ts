// oxlint-disable effecttsgo/node-builtin-import -- APNs requires ES256 IEEE-P1363 JWT signing and persistent HTTP/2 sessions.
import * as NodeCrypto from "node:crypto";
import * as NodeHttp2 from "node:http2";

import type { CoordinatorApsEnvironment, EnvironmentId, ThreadId } from "@t3tools/contracts";
import { liveActivityRows, type AgentActivityAggregateState } from "@t3tools/shared/agentAwareness";
import { leadAvatar } from "@t3tools/shared/leadAvatar";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const DEFAULT_APNS_BUNDLE_ID = "xyz.carlosdp.wade";
const LIVE_ACTIVITY_NAME = "AgentActivity";
const JWT_CACHE_TTL_MS = 45 * 60_000;
const APNS_REQUEST_TIMEOUT_MS = 10_000;
const STALE_AFTER_SECONDS = 10 * 60;
const DISMISS_AFTER_SECONDS = 5 * 60;
const CONTENTLESS_DISMISS_AFTER_SECONDS = 15;
const MAX_LIVE_ACTIVITY_PAYLOAD_BYTES = 4096;
const MAX_SUMMARY_TEXT_LENGTH = 120;
const MIN_FITTED_TEXT_LENGTH = 8;

const PERMANENT_APNS_TOKEN_REASONS = new Set([
  "BadDeviceToken",
  "DeviceTokenNotForTopic",
  "Unregistered",
]);

const ApnsErrorResponseJson = Schema.fromJsonString(
  Schema.Struct({
    reason: Schema.optional(Schema.String),
  }),
);
const decodeApnsErrorResponseJson = Schema.decodeUnknownOption(ApnsErrorResponseJson);

const encodeUnknownJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

export interface CoordinatorApnsDeliveryResult {
  readonly ok: boolean;
  readonly status: number;
  readonly reason?: string;
  readonly apnsId: string | null;
}

export interface CoordinatorApnsLiveActivityAlert {
  readonly title: string;
  readonly body: string;
}

export interface CoordinatorApnsNotificationInput {
  readonly token: string;
  readonly apsEnvironment: CoordinatorApsEnvironment;
  readonly bundleId?: string;
  readonly title: string;
  readonly body: string;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly deepLink: string;
}

export type CoordinatorApnsLiveActivityInput =
  | {
      readonly token: string;
      readonly apsEnvironment: CoordinatorApsEnvironment;
      readonly bundleId?: string;
      readonly event: "update";
      readonly state: AgentActivityAggregateState;
      readonly alert?: CoordinatorApnsLiveActivityAlert | null;
    }
  | {
      readonly token: string;
      readonly apsEnvironment: CoordinatorApsEnvironment;
      readonly bundleId?: string;
      readonly event: "end";
      readonly state: AgentActivityAggregateState | null;
      readonly alert?: CoordinatorApnsLiveActivityAlert | null;
    };

export class CoordinatorApnsRequestError extends Schema.TaggedError<CoordinatorApnsRequestError>()(
  "CoordinatorApnsRequestError",
  {
    pushType: Schema.Literals(["alert", "liveactivity"]),
    environment: Schema.Literals(["sandbox", "production"]),
    stage: Schema.Literals(["sign-jwt", "connect", "request", "timeout"]),
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `APNs ${this.pushType} request failed during ${this.stage} (${this.environment}).`;
  }
}

export class CoordinatorApnsClient extends Context.Service<
  CoordinatorApnsClient,
  {
    readonly isConfigured: boolean;
    readonly defaultBundleId: string;
    readonly sendNotification: (
      input: CoordinatorApnsNotificationInput,
    ) => Effect.Effect<CoordinatorApnsDeliveryResult, CoordinatorApnsRequestError>;
    readonly sendLiveActivity: (
      input: CoordinatorApnsLiveActivityInput,
    ) => Effect.Effect<CoordinatorApnsDeliveryResult, CoordinatorApnsRequestError>;
  }
>()("t3/coordinator/CoordinatorApnsClient") {}

interface ResolvedApnsCredentials {
  readonly teamId: string;
  readonly keyId: string;
  readonly privateKey: NodeCrypto.KeyObject;
  readonly defaultBundleId: string;
  readonly environmentOverride: CoordinatorApsEnvironment | null;
}

interface CoordinatorApnsClientOptions {
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly authorityByEnvironment?: Partial<Record<CoordinatorApsEnvironment, string>>;
  readonly connectOptions?: NodeHttp2.SecureClientSessionOptions;
  readonly requestTimeoutMs?: number;
}

export function isPermanentApnsTokenFailure(result: CoordinatorApnsDeliveryResult): boolean {
  if (result.ok) {
    return false;
  }
  if (result.status === 410) {
    return true;
  }
  return (
    result.status === 400 &&
    result.reason !== undefined &&
    PERMANENT_APNS_TOKEN_REASONS.has(result.reason)
  );
}

function truncateText(value: string, maxLength: number): string {
  const trimmed = value.trim();
  if (trimmed.length <= maxLength) {
    return trimmed;
  }
  return (
    trimmed
      .slice(0, Math.max(0, maxLength - 3))
      .replace(/[\uD800-\uDBFF]$/, "")
      .trimEnd() + "..."
  );
}

function sanitizeDeepLink(value: string): string {
  const trimmed = value.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) {
    return "/";
  }
  return trimmed;
}

export function signApnsProviderJwt(input: {
  readonly teamId: string;
  readonly keyId: string;
  readonly privateKey: NodeCrypto.KeyObject | string;
  readonly issuedAtSeconds: number;
}): string {
  const header = Buffer.from(
    encodeUnknownJson({ alg: "ES256", kid: input.keyId }),
    "utf8",
  ).toString("base64url");
  const payload = Buffer.from(
    encodeUnknownJson({ iss: input.teamId, iat: input.issuedAtSeconds }),
    "utf8",
  ).toString("base64url");
  const signingInput = `${header}.${payload}`;
  const signKey =
    typeof input.privateKey === "string"
      ? { key: input.privateKey, dsaEncoding: "ieee-p1363" as const }
      : { key: input.privateKey, dsaEncoding: "ieee-p1363" as const };
  const signature = NodeCrypto.sign("sha256", Buffer.from(signingInput, "utf8"), signKey);
  return `${signingInput}.${signature.toString("base64url")}`;
}

export function buildApnsNotificationPayload(input: {
  readonly title: string;
  readonly body: string;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly deepLink: string;
}) {
  return {
    aps: {
      alert: {
        title: truncateText(input.title, MAX_SUMMARY_TEXT_LENGTH),
        body: truncateText(input.body, MAX_SUMMARY_TEXT_LENGTH),
      },
      sound: "default",
      ...(input.threadId.length > 0 ? { "mutable-content": 1 } : {}),
      "thread-id":
        input.threadId.length > 0 ? `${input.environmentId}/${input.threadId}` : "t3-agent-alerts",
    },
    // Expo iOS exposes userInfo.body as notification.content.data for remote pushes.
    body: {
      environmentId: input.environmentId,
      threadId: input.threadId,
      ...(input.threadId.length > 0 ? { leadAvatar: leadAvatar(input.threadId) } : {}),
      deepLink: sanitizeDeepLink(input.deepLink),
    },
  };
}

function liveActivityAlertPayload(alert: CoordinatorApnsLiveActivityAlert) {
  return {
    alert: {
      title: alert.title,
      body: alert.body,
      sound: "default",
    },
  };
}

function liveActivityContentState(
  state: AgentActivityAggregateState,
  titleLength: number,
  scheme: string,
) {
  return {
    name: LIVE_ACTIVITY_NAME,
    props: encodeUnknownJson({
      ...state,
      urlScheme: scheme,
      activities: liveActivityRows(
        state.activities,
        titleLength,
        titleLength === MIN_FITTED_TEXT_LENGTH,
      ),
    }),
  };
}

type BuildLiveActivityPayloadInput =
  | {
      readonly event: "update";
      readonly state: AgentActivityAggregateState;
      readonly alert?: CoordinatorApnsLiveActivityAlert | null;
      readonly nowEpochSeconds: number;
    }
  | {
      readonly event: "end";
      readonly state: AgentActivityAggregateState | null;
      readonly alert?: CoordinatorApnsLiveActivityAlert | null;
      readonly nowEpochSeconds: number;
    };

function buildRawLiveActivityRequest(
  input: BuildLiveActivityPayloadInput,
  titleLength: number,
  scheme: string,
) {
  const timestamp = input.nowEpochSeconds;
  if (input.event === "end") {
    const payload = {
      aps: {
        timestamp,
        event: "end" as const,
        ...(input.state
          ? { "content-state": liveActivityContentState(input.state, titleLength, scheme) }
          : {}),
        ...(input.alert ? liveActivityAlertPayload(input.alert) : {}),
        "dismissal-date":
          timestamp + (input.state ? DISMISS_AFTER_SECONDS : CONTENTLESS_DISMISS_AFTER_SECONDS),
      },
    };
    return {
      event: input.event,
      priority: "10" as const,
      payload,
      payloadJson: encodeUnknownJson(payload),
    };
  }

  const payload = {
    aps: {
      timestamp,
      event: "update" as const,
      ...(input.alert ? liveActivityAlertPayload(input.alert) : {}),
      "content-state": liveActivityContentState(input.state, titleLength, scheme),
      "stale-date": timestamp + STALE_AFTER_SECONDS,
    },
  };
  return {
    event: input.event,
    priority: (input.alert ? "10" : "5") as "5" | "10",
    payload,
    payloadJson: encodeUnknownJson(payload),
  };
}

function fitsLiveActivityLimit(payloadJson: string): boolean {
  return Buffer.byteLength(payloadJson, "utf8") <= MAX_LIVE_ACTIVITY_PAYLOAD_BYTES;
}

export function buildApnsLiveActivityRequest(
  input: BuildLiveActivityPayloadInput,
  bundleId = DEFAULT_APNS_BUNDLE_ID,
) {
  const scheme =
    bundleId === "xyz.carlosdp.wade.dev"
      ? "wade-dev"
      : bundleId === "xyz.carlosdp.wade.preview"
        ? "wade-preview"
        : "wade";
  let maxLength = MAX_SUMMARY_TEXT_LENGTH;
  let request = buildRawLiveActivityRequest(input, maxLength, scheme);
  while (!fitsLiveActivityLimit(request.payloadJson) && maxLength > MIN_FITTED_TEXT_LENGTH) {
    maxLength = Math.max(MIN_FITTED_TEXT_LENGTH, Math.floor(maxLength / 2));
    request = buildRawLiveActivityRequest(
      {
        ...input,
        alert: input.alert
          ? {
              title: truncateText(input.alert.title, maxLength),
              body: truncateText(input.alert.body, maxLength),
            }
          : null,
      },
      maxLength,
      scheme,
    );
  }
  return request;
}

function readEnvVar(
  env: Readonly<Record<string, string | undefined>>,
  primary: string,
  fallback: string,
): string | undefined {
  const first = env[primary]?.trim();
  if (first && first.length > 0) {
    return first;
  }
  const second = env[fallback]?.trim();
  return second && second.length > 0 ? second : undefined;
}

function parseEnvironmentOverride(raw: string | undefined): CoordinatorApsEnvironment | null {
  const normalized = raw?.trim().toLowerCase();
  if (normalized === "sandbox" || normalized === "production") {
    return normalized;
  }
  return null;
}

function apnsReasonFromBody(body: string): string | undefined {
  const trimmed = body.trim();
  if (trimmed.length === 0) {
    return undefined;
  }
  return Option.match(decodeApnsErrorResponseJson(trimmed), {
    onNone: () => trimmed,
    onSome: (parsed) => parsed.reason ?? trimmed,
  });
}

function defaultAuthority(environment: CoordinatorApsEnvironment): string {
  return environment === "production"
    ? "https://api.push.apple.com"
    : "https://api.sandbox.push.apple.com";
}

const resolveCredentials = Effect.fn("CoordinatorApnsClient.resolveCredentials")(function* (
  env: Readonly<Record<string, string | undefined>>,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const enabledFlag = readEnvVar(env, "T3CODE_APNS_ENABLED", "APNS_ENABLED")?.toLowerCase();
  if (enabledFlag === "false" || enabledFlag === "0") {
    return null;
  }

  const teamId = readEnvVar(env, "T3CODE_APNS_TEAM_ID", "APNS_TEAM_ID");
  const keyId = readEnvVar(env, "T3CODE_APNS_KEY_ID", "APNS_KEY_ID");
  const inlineKey = readEnvVar(env, "T3CODE_APNS_PRIVATE_KEY", "APNS_PRIVATE_KEY");
  const keyPath = readEnvVar(env, "T3CODE_APNS_PRIVATE_KEY_PATH", "APNS_PRIVATE_KEY_PATH");
  const defaultBundleId =
    readEnvVar(env, "T3CODE_APNS_BUNDLE_ID", "APNS_BUNDLE_ID") ?? DEFAULT_APNS_BUNDLE_ID;
  const environmentOverride = parseEnvironmentOverride(
    readEnvVar(env, "T3CODE_APNS_ENVIRONMENT", "APNS_ENVIRONMENT"),
  );

  if (!teamId || !keyId) {
    return null;
  }

  let privateKeyPem: string | null = null;
  if (inlineKey) {
    privateKeyPem = inlineKey.replace(/\\n/g, "\n");
  } else if (keyPath) {
    privateKeyPem = yield* fileSystem
      .readFileString(keyPath)
      .pipe(
        Effect.catch((cause) =>
          Effect.logWarning("Failed to read APNs private key file", { keyPath, cause }).pipe(
            Effect.as(null),
          ),
        ),
      );
  }

  if (!privateKeyPem) {
    return null;
  }

  const privateKey = yield* Effect.try({
    try: () => NodeCrypto.createPrivateKey(privateKeyPem),
    catch: (cause) =>
      new CoordinatorApnsRequestError({
        pushType: "alert",
        environment: environmentOverride ?? "production",
        stage: "sign-jwt",
        cause,
      }),
  }).pipe(
    Effect.catch((cause) =>
      Effect.logWarning("Invalid APNs private key PEM; disabling APNs client", { cause }).pipe(
        Effect.as(null),
      ),
    ),
  );
  if (privateKey === null) {
    return null;
  }

  return {
    teamId,
    keyId,
    privateKey,
    defaultBundleId,
    environmentOverride,
  } satisfies ResolvedApnsCredentials;
});

export const makeWithOptions = Effect.fn("CoordinatorApnsClient.makeWithOptions")(function* (
  options?: CoordinatorApnsClientOptions,
) {
  const env = options?.env ?? process.env;
  const credentials = yield* resolveCredentials(env);
  const requestTimeoutMs = options?.requestTimeoutMs ?? APNS_REQUEST_TIMEOUT_MS;
  const sessions = new Map<string, NodeHttp2.ClientHttp2Session>();
  let cachedJwt: { readonly token: string; readonly issuedAtMs: number } | null = null;

  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      for (const session of sessions.values()) {
        if (!session.closed && !session.destroyed) {
          session.close();
        }
      }
      sessions.clear();
    }),
  );

  const getProviderJwt = Effect.fnUntraced(function* (
    creds: ResolvedApnsCredentials,
    pushType: "alert" | "liveactivity",
    environment: CoordinatorApsEnvironment,
    forceRefresh: boolean,
  ) {
    const nowMs = yield* Clock.currentTimeMillis;
    if (!forceRefresh && cachedJwt !== null && nowMs - cachedJwt.issuedAtMs < JWT_CACHE_TTL_MS) {
      return cachedJwt.token;
    }
    const token = yield* Effect.try({
      try: () =>
        signApnsProviderJwt({
          teamId: creds.teamId,
          keyId: creds.keyId,
          privateKey: creds.privateKey,
          issuedAtSeconds: Math.floor(nowMs / 1_000),
        }),
      catch: (cause) =>
        new CoordinatorApnsRequestError({
          pushType,
          environment,
          stage: "sign-jwt",
          cause,
        }),
    });
    cachedJwt = { token, issuedAtMs: nowMs };
    return token;
  });

  const getSession = (authority: string): NodeHttp2.ClientHttp2Session => {
    const existing = sessions.get(authority);
    if (existing && !existing.closed && !existing.destroyed) {
      return existing;
    }
    const session = NodeHttp2.connect(authority, options?.connectOptions);
    session.unref();
    const evict = () => {
      if (sessions.get(authority) === session) {
        sessions.delete(authority);
      }
    };
    session.on("close", evict);
    session.on("goaway", evict);
    session.on("error", evict);
    sessions.set(authority, session);
    return session;
  };

  const dispatchOnce = Effect.fnUntraced(function* (input: {
    readonly creds: ResolvedApnsCredentials;
    readonly token: string;
    readonly environment: CoordinatorApsEnvironment;
    readonly pushType: "alert" | "liveactivity";
    readonly topic: string;
    readonly priority: "5" | "10";
    readonly payloadJson: string;
    readonly forceRefreshJwt: boolean;
  }) {
    const jwt = yield* getProviderJwt(
      input.creds,
      input.pushType,
      input.environment,
      input.forceRefreshJwt,
    );
    const authority =
      options?.authorityByEnvironment?.[input.environment] ?? defaultAuthority(input.environment);

    const session = yield* Effect.try({
      try: () => getSession(authority),
      catch: (cause) =>
        new CoordinatorApnsRequestError({
          pushType: input.pushType,
          environment: input.environment,
          stage: "connect",
          cause,
        }),
    });

    const bodyBuffer = Buffer.from(input.payloadJson, "utf8");

    return yield* Effect.callback<CoordinatorApnsDeliveryResult, CoordinatorApnsRequestError>(
      (resume) => {
        let settled = false;
        const finish = (
          effect: Effect.Effect<CoordinatorApnsDeliveryResult, CoordinatorApnsRequestError>,
        ) => {
          if (settled) {
            return;
          }
          settled = true;
          resume(effect);
        };

        let req: NodeHttp2.ClientHttp2Stream;
        try {
          req = session.request({
            ":method": "POST",
            ":path": `/3/device/${encodeURIComponent(input.token)}`,
            authorization: `bearer ${jwt}`,
            "apns-push-type": input.pushType,
            "apns-topic": input.topic,
            "apns-priority": input.priority,
            "content-type": "application/json",
            "content-length": bodyBuffer.byteLength,
          });
        } catch (cause) {
          finish(
            Effect.fail(
              new CoordinatorApnsRequestError({
                pushType: input.pushType,
                environment: input.environment,
                stage: "request",
                cause,
              }),
            ),
          );
          return;
        }

        let status = 0;
        let apnsId: string | null = null;
        const chunks: Buffer[] = [];

        req.setTimeout(requestTimeoutMs, () => {
          req.close(NodeHttp2.constants.NGHTTP2_CANCEL);
          finish(
            Effect.fail(
              new CoordinatorApnsRequestError({
                pushType: input.pushType,
                environment: input.environment,
                stage: "timeout",
                cause: `APNs request timed out after ${requestTimeoutMs}ms`,
              }),
            ),
          );
        });

        req.on("response", (headers) => {
          const rawStatus = headers[":status"];
          status = typeof rawStatus === "number" ? rawStatus : Number(rawStatus ?? 0);
          const rawApnsId = headers["apns-id"];
          apnsId =
            typeof rawApnsId === "string"
              ? rawApnsId
              : Array.isArray(rawApnsId)
                ? (rawApnsId[0] ?? null)
                : null;
        });

        req.on("data", (chunk: Buffer | string) => {
          chunks.push(typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk);
        });

        req.on("end", () => {
          const rawBody = Buffer.concat(chunks).toString("utf8");
          const reason = apnsReasonFromBody(rawBody);
          finish(
            Effect.succeed({
              ok: status >= 200 && status < 300,
              status,
              ...(reason === undefined ? {} : { reason }),
              apnsId,
            }),
          );
        });

        req.on("error", (cause) => {
          finish(
            Effect.fail(
              new CoordinatorApnsRequestError({
                pushType: input.pushType,
                environment: input.environment,
                stage: "request",
                cause,
              }),
            ),
          );
        });

        req.end(bodyBuffer);

        return Effect.sync(() => {
          if (!req.closed && !req.destroyed) {
            req.close(NodeHttp2.constants.NGHTTP2_CANCEL);
          }
        });
      },
    );
  });

  const dispatchWithJwtRetry = Effect.fnUntraced(function* (input: {
    readonly creds: ResolvedApnsCredentials;
    readonly token: string;
    readonly environment: CoordinatorApsEnvironment;
    readonly pushType: "alert" | "liveactivity";
    readonly topic: string;
    readonly priority: "5" | "10";
    readonly payloadJson: string;
  }) {
    const first = yield* dispatchOnce({ ...input, forceRefreshJwt: false });
    if (first.status === 403 && first.reason === "ExpiredProviderToken") {
      cachedJwt = null;
      return yield* dispatchOnce({ ...input, forceRefreshJwt: true });
    }
    return first;
  });

  const sendNotification: CoordinatorApnsClient["Service"]["sendNotification"] = Effect.fn(
    "CoordinatorApnsClient.sendNotification",
  )(function* (input) {
    if (credentials === null) {
      return {
        ok: false,
        status: 0,
        reason: "ApnsNotConfigured",
        apnsId: null,
      };
    }
    const environment = credentials.environmentOverride ?? input.apsEnvironment;
    const bundleId = input.bundleId ?? credentials.defaultBundleId;
    const payloadJson = encodeUnknownJson(
      buildApnsNotificationPayload({
        title: input.title,
        body: input.body,
        environmentId: input.environmentId,
        threadId: input.threadId,
        deepLink: input.deepLink,
      }),
    );
    return yield* dispatchWithJwtRetry({
      creds: credentials,
      token: input.token,
      environment,
      pushType: "alert",
      topic: bundleId,
      priority: "10",
      payloadJson,
    });
  });

  const sendLiveActivity: CoordinatorApnsClient["Service"]["sendLiveActivity"] = Effect.fn(
    "CoordinatorApnsClient.sendLiveActivity",
  )(function* (input) {
    if (credentials === null) {
      return {
        ok: false,
        status: 0,
        reason: "ApnsNotConfigured",
        apnsId: null,
      };
    }
    const environment = credentials.environmentOverride ?? input.apsEnvironment;
    const bundleId = input.bundleId ?? credentials.defaultBundleId;
    const nowEpochSeconds = Math.floor((yield* Clock.currentTimeMillis) / 1_000);
    const built =
      input.event === "end"
        ? buildApnsLiveActivityRequest(
            {
              event: "end",
              state: input.state,
              alert: input.alert ?? null,
              nowEpochSeconds,
            },
            bundleId,
          )
        : buildApnsLiveActivityRequest(
            {
              event: "update",
              state: input.state,
              alert: input.alert ?? null,
              nowEpochSeconds,
            },
            bundleId,
          );
    return yield* dispatchWithJwtRetry({
      creds: credentials,
      token: input.token,
      environment,
      pushType: "liveactivity",
      topic: `${bundleId}.push-type.liveactivity`,
      priority: built.priority,
      payloadJson: built.payloadJson,
    });
  });

  return CoordinatorApnsClient.of({
    isConfigured: credentials !== null,
    defaultBundleId: credentials?.defaultBundleId ?? DEFAULT_APNS_BUNDLE_ID,
    sendNotification,
    sendLiveActivity,
  });
});

export const layer = Layer.effect(CoordinatorApnsClient, makeWithOptions());
