// oxlint-disable effecttsgo/node-builtin-import -- Coordinator member tokens use SHA-256 hashing and timing-safe comparison.
import * as NodeCrypto from "node:crypto";

import { EnvironmentId, TrimmedNonEmptyString } from "@t3tools/contracts/baseSchemas";
import {
  CoordinatorApsEnvironment,
  CoordinatorPushPreferences,
  CoordinatorUpstreamStatus,
  type CoordinatorDeviceRegistrationRequest,
  type CoordinatorLiveActivityRegistrationRequest,
} from "@t3tools/contracts/environmentHttp";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";

const HUB_CONFIG_FILENAME = "coordinator-hub.json";
const UPSTREAM_CONFIG_FILENAME = "coordinator-upstream.json";
const APNS_RELAY_CONFIG_FILENAME = "coordinator-apns-relay.json";
const MEMBER_TOKEN_SECRET_NAME = "coordinator-member-token";
const APNS_RELAY_TOKEN_SECRET_NAME = "coordinator-apns-relay-token";

const DEFAULT_PUSH_PREFERENCES: CoordinatorPushPreferences = {
  notificationsEnabled: true,
  liveActivitiesEnabled: true,
  notifyOnApproval: true,
  notifyOnInput: true,
  notifyOnCompletion: true,
  notifyOnFailure: true,
};

const StoredCoordinatorMemberSchema = Schema.Struct({
  environmentId: EnvironmentId,
  label: Schema.String,
  tokenHash: Schema.String,
  addedAt: Schema.String,
  lastSeenAt: Schema.NullOr(Schema.String),
});
export type StoredCoordinatorMember = typeof StoredCoordinatorMemberSchema.Type;

const StoredCoordinatorDeviceSchema = Schema.Struct({
  deviceId: TrimmedNonEmptyString,
  label: Schema.String,
  platform: Schema.Literal("ios"),
  bundleId: TrimmedNonEmptyString,
  apsEnvironment: CoordinatorApsEnvironment,
  pushToken: Schema.NullOr(TrimmedNonEmptyString),
  activityPushToken: Schema.NullOr(TrimmedNonEmptyString),
  remoteStartedAt: Schema.NullOr(Schema.String),
  lastAggregateJson: Schema.NullOr(Schema.String),
  lastLiveActivityDeliveryAt: Schema.NullOr(Schema.String),
  preferences: CoordinatorPushPreferences,
  updatedAt: Schema.String,
});
export type StoredCoordinatorDevice = typeof StoredCoordinatorDeviceSchema.Type;

const StoredCoordinatorHubConfigSchema = Schema.Struct({
  enabled: Schema.Boolean,
  members: Schema.Array(StoredCoordinatorMemberSchema),
  devices: Schema.Array(StoredCoordinatorDeviceSchema),
});
export type StoredCoordinatorHubConfig = typeof StoredCoordinatorHubConfigSchema.Type;

const StoredCoordinatorUpstreamConfigSchema = Schema.Struct({
  coordinatorEnvironmentId: EnvironmentId,
  coordinatorLabel: Schema.String,
  coordinatorUrl: TrimmedNonEmptyString,
  status: Schema.optionalKey(CoordinatorUpstreamStatus),
  lastSyncedAt: Schema.NullOr(Schema.String),
  lastError: Schema.NullOr(Schema.String),
});
export interface StoredCoordinatorUpstreamConfig {
  readonly coordinatorEnvironmentId: EnvironmentId;
  readonly coordinatorLabel: string;
  readonly coordinatorUrl: string;
  readonly status: CoordinatorUpstreamStatus;
  readonly lastSyncedAt: string | null;
  readonly lastError: string | null;
}

const HubConfigJson = Schema.fromJsonString(StoredCoordinatorHubConfigSchema);
const decodeHubConfigJson = Schema.decodeUnknownEffect(HubConfigJson);
const encodeHubConfigJson = Schema.encodeEffect(HubConfigJson);

const UpstreamConfigJson = Schema.fromJsonString(StoredCoordinatorUpstreamConfigSchema);
const decodeUpstreamConfigJson = Schema.decodeUnknownEffect(UpstreamConfigJson);
const encodeUpstreamConfigJson = Schema.encodeEffect(UpstreamConfigJson);

const StoredCoordinatorApnsRelayConfigSchema = Schema.Struct({
  url: TrimmedNonEmptyString,
  updatedAt: Schema.String,
});
export type StoredCoordinatorApnsRelayConfig = typeof StoredCoordinatorApnsRelayConfigSchema.Type;

const ApnsRelayConfigJson = Schema.fromJsonString(StoredCoordinatorApnsRelayConfigSchema);
const decodeApnsRelayConfigJson = Schema.decodeUnknownEffect(ApnsRelayConfigJson);
const encodeApnsRelayConfigJson = Schema.encodeEffect(ApnsRelayConfigJson);

const EMPTY_HUB_CONFIG: StoredCoordinatorHubConfig = {
  enabled: false,
  members: [],
  devices: [],
};

export class CoordinatorStoreError extends Schema.TaggedError<CoordinatorStoreError>()(
  "CoordinatorStoreError",
  {
    operation: Schema.Literals([
      "read-hub",
      "write-hub",
      "read-upstream",
      "write-upstream",
      "clear-upstream",
      "read-apns-relay",
      "write-apns-relay",
      "clear-apns-relay",
      "read-secret",
      "write-secret",
      "remove-secret",
    ]),
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Coordinator persistence failed (${this.operation}).`;
  }
}

export function hashCoordinatorMemberToken(token: string): string {
  return NodeCrypto.createHash("sha256").update(token, "utf8").digest("hex");
}

function timingSafeHexEqual(leftHex: string, rightHex: string): boolean {
  const left = Buffer.from(leftHex, "hex");
  const right = Buffer.from(rightHex, "hex");
  if (left.byteLength !== 32 || right.byteLength !== 32) {
    return false;
  }
  return NodeCrypto.timingSafeEqual(left, right);
}

function normalizeUpstreamConfig(
  raw: typeof StoredCoordinatorUpstreamConfigSchema.Type,
): StoredCoordinatorUpstreamConfig {
  const status: CoordinatorUpstreamStatus =
    raw.status ??
    (raw.lastError === null && raw.lastSyncedAt !== null ? "connected" : "unreachable");
  return {
    coordinatorEnvironmentId: raw.coordinatorEnvironmentId,
    coordinatorLabel: raw.coordinatorLabel,
    coordinatorUrl: raw.coordinatorUrl,
    status,
    lastSyncedAt: raw.lastSyncedAt,
    lastError: raw.lastError,
  };
}

export class CoordinatorStore extends Context.Service<
  CoordinatorStore,
  {
    readonly getHubConfig: Effect.Effect<StoredCoordinatorHubConfig, CoordinatorStoreError>;
    readonly setHubEnabled: (
      enabled: boolean,
    ) => Effect.Effect<StoredCoordinatorHubConfig, CoordinatorStoreError>;
    readonly upsertMember: (input: {
      readonly environmentId: EnvironmentId;
      readonly label: string;
      readonly tokenHash: string;
      readonly addedAt: string;
    }) => Effect.Effect<StoredCoordinatorMember, CoordinatorStoreError>;
    readonly findMemberByToken: (
      token: string,
    ) => Effect.Effect<
      { readonly hubEnabled: boolean; readonly member: StoredCoordinatorMember | null },
      CoordinatorStoreError
    >;
    readonly revokeMember: (
      environmentId: EnvironmentId,
    ) => Effect.Effect<boolean, CoordinatorStoreError>;
    readonly touchMemberLastSeen: (
      environmentId: EnvironmentId,
      seenAt: string,
    ) => Effect.Effect<void, CoordinatorStoreError>;
    readonly listDevices: Effect.Effect<
      ReadonlyArray<StoredCoordinatorDevice>,
      CoordinatorStoreError
    >;
    readonly upsertDevice: (
      input: CoordinatorDeviceRegistrationRequest & { readonly updatedAt: string },
    ) => Effect.Effect<StoredCoordinatorDevice, CoordinatorStoreError>;
    readonly removeDevice: (deviceId: string) => Effect.Effect<boolean, CoordinatorStoreError>;
    readonly registerLiveActivity: (
      input: CoordinatorLiveActivityRegistrationRequest & {
        readonly defaultBundleId: string;
        readonly updatedAt: string;
      },
    ) => Effect.Effect<StoredCoordinatorDevice, CoordinatorStoreError>;
    readonly markLiveActivityDelivery: (input: {
      readonly deviceId: string;
      readonly lastAggregateJson: string | null;
      readonly deliveredAt: string;
      readonly clearActivityToken?: boolean;
    }) => Effect.Effect<void, CoordinatorStoreError>;
    readonly clearDeviceToken: (input: {
      readonly deviceId: string;
      readonly kind: "push" | "liveActivity";
    }) => Effect.Effect<void, CoordinatorStoreError>;
    readonly getUpstreamConfig: Effect.Effect<
      StoredCoordinatorUpstreamConfig | null,
      CoordinatorStoreError
    >;
    readonly getUpstream: Effect.Effect<
      { readonly config: StoredCoordinatorUpstreamConfig; readonly memberToken: string } | null,
      CoordinatorStoreError
    >;
    readonly saveUpstream: (input: {
      readonly coordinatorEnvironmentId: EnvironmentId;
      readonly coordinatorLabel: string;
      readonly coordinatorUrl: string;
      readonly memberToken: string;
      readonly status: CoordinatorUpstreamStatus;
      readonly lastSyncedAt: string | null;
      readonly lastError: string | null;
    }) => Effect.Effect<StoredCoordinatorUpstreamConfig, CoordinatorStoreError>;
    readonly clearUpstream: Effect.Effect<void, CoordinatorStoreError>;
    readonly recordUpstreamSyncOutcome: (input: {
      readonly status: CoordinatorUpstreamStatus;
      readonly lastSyncedAt?: string | null;
      readonly lastError: string | null;
    }) => Effect.Effect<void, CoordinatorStoreError>;
    readonly getApnsRelayConfig: Effect.Effect<
      StoredCoordinatorApnsRelayConfig | null,
      CoordinatorStoreError
    >;
    readonly getApnsRelay: Effect.Effect<
      { readonly config: StoredCoordinatorApnsRelayConfig; readonly token: string } | null,
      CoordinatorStoreError
    >;
    readonly saveApnsRelay: (input: {
      readonly url: string;
      readonly token: string;
      readonly updatedAt: string;
    }) => Effect.Effect<StoredCoordinatorApnsRelayConfig, CoordinatorStoreError>;
    readonly clearApnsRelay: Effect.Effect<void, CoordinatorStoreError>;
  }
>()("t3/coordinator/CoordinatorStore") {}

const make = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const serverConfig = yield* ServerConfig.ServerConfig;
  const secretStore = yield* ServerSecretStore.ServerSecretStore;

  const hubPath = path.join(serverConfig.stateDir, HUB_CONFIG_FILENAME);
  const upstreamPath = path.join(serverConfig.stateDir, UPSTREAM_CONFIG_FILENAME);
  const apnsRelayPath = path.join(serverConfig.stateDir, APNS_RELAY_CONFIG_FILENAME);
  const lock = yield* Semaphore.make(1);

  let cachedHub: StoredCoordinatorHubConfig | undefined;
  let cachedUpstream: StoredCoordinatorUpstreamConfig | null | undefined;
  let cachedApnsRelay: StoredCoordinatorApnsRelayConfig | null | undefined;

  const writeAtomicJson = Effect.fnUntraced(function* (
    filePath: string,
    contents: string,
    operation: "write-hub" | "write-upstream" | "write-apns-relay",
  ) {
    yield* fileSystem
      .makeDirectory(serverConfig.stateDir, { recursive: true })
      .pipe(Effect.mapError((cause) => new CoordinatorStoreError({ operation, cause })));
    const tempPath = `${filePath}.${NodeCrypto.randomUUID()}.tmp`;
    yield* Effect.gen(function* () {
      yield* fileSystem.writeFileString(tempPath, contents);
      yield* fileSystem.chmod(tempPath, 0o600);
      yield* fileSystem.rename(tempPath, filePath);
      yield* fileSystem.chmod(filePath, 0o600);
    }).pipe(
      Effect.catch((cause) =>
        fileSystem
          .remove(tempPath)
          .pipe(
            Effect.ignore,
            Effect.andThen(Effect.fail(new CoordinatorStoreError({ operation, cause }))),
          ),
      ),
    );
  });

  const loadHubUnlocked = Effect.fnUntraced(function* () {
    if (cachedHub !== undefined) {
      return cachedHub;
    }
    const raw = yield* fileSystem.readFileString(hubPath).pipe(
      Effect.asSome,
      Effect.catch((cause) =>
        cause.reason._tag === "NotFound"
          ? Effect.succeedNone
          : Effect.fail(new CoordinatorStoreError({ operation: "read-hub", cause })),
      ),
    );
    if (Option.isNone(raw)) {
      cachedHub = EMPTY_HUB_CONFIG;
      return cachedHub;
    }
    const decoded = yield* decodeHubConfigJson(raw.value).pipe(
      Effect.mapError((cause) => new CoordinatorStoreError({ operation: "read-hub", cause })),
    );
    cachedHub = decoded;
    return decoded;
  });

  const persistHubUnlocked = Effect.fnUntraced(function* (next: StoredCoordinatorHubConfig) {
    const encoded = yield* encodeHubConfigJson(next).pipe(
      Effect.mapError((cause) => new CoordinatorStoreError({ operation: "write-hub", cause })),
    );
    yield* writeAtomicJson(hubPath, encoded, "write-hub");
    cachedHub = next;
    return next;
  });

  const loadUpstreamConfigUnlocked = Effect.fnUntraced(function* () {
    if (cachedUpstream !== undefined) {
      return cachedUpstream;
    }
    const raw = yield* fileSystem.readFileString(upstreamPath).pipe(
      Effect.asSome,
      Effect.catch((cause) =>
        cause.reason._tag === "NotFound"
          ? Effect.succeedNone
          : Effect.fail(new CoordinatorStoreError({ operation: "read-upstream", cause })),
      ),
    );
    if (Option.isNone(raw)) {
      cachedUpstream = null;
      return null;
    }
    const decoded = yield* decodeUpstreamConfigJson(raw.value).pipe(
      Effect.map(normalizeUpstreamConfig),
      Effect.mapError((cause) => new CoordinatorStoreError({ operation: "read-upstream", cause })),
    );
    cachedUpstream = decoded;
    return decoded;
  });

  const persistUpstreamConfigUnlocked = Effect.fnUntraced(function* (
    next: StoredCoordinatorUpstreamConfig,
  ) {
    const encoded = yield* encodeUpstreamConfigJson(next).pipe(
      Effect.mapError((cause) => new CoordinatorStoreError({ operation: "write-upstream", cause })),
    );
    yield* writeAtomicJson(upstreamPath, encoded, "write-upstream");
    cachedUpstream = next;
    return next;
  });

  const loadApnsRelayConfigUnlocked = Effect.fnUntraced(function* () {
    if (cachedApnsRelay !== undefined) {
      return cachedApnsRelay;
    }
    const raw = yield* fileSystem.readFileString(apnsRelayPath).pipe(
      Effect.asSome,
      Effect.catch((cause) =>
        cause.reason._tag === "NotFound"
          ? Effect.succeedNone
          : Effect.fail(new CoordinatorStoreError({ operation: "read-apns-relay", cause })),
      ),
    );
    if (Option.isNone(raw)) {
      cachedApnsRelay = null;
      return null;
    }
    const decoded = yield* decodeApnsRelayConfigJson(raw.value).pipe(
      Effect.mapError(
        (cause) => new CoordinatorStoreError({ operation: "read-apns-relay", cause }),
      ),
    );
    cachedApnsRelay = decoded;
    return decoded;
  });

  const persistApnsRelayConfigUnlocked = Effect.fnUntraced(function* (
    next: StoredCoordinatorApnsRelayConfig,
  ) {
    const encoded = yield* encodeApnsRelayConfigJson(next).pipe(
      Effect.mapError(
        (cause) => new CoordinatorStoreError({ operation: "write-apns-relay", cause }),
      ),
    );
    yield* writeAtomicJson(apnsRelayPath, encoded, "write-apns-relay");
    cachedApnsRelay = next;
    return next;
  });

  const withLock = <A, E>(effect: Effect.Effect<A, E>) => lock.withPermits(1)(effect);

  const getHubConfig = withLock(loadHubUnlocked()).pipe(
    Effect.withSpan("CoordinatorStore.getHubConfig"),
  );

  const setHubEnabled = Effect.fn("CoordinatorStore.setHubEnabled")(function* (enabled: boolean) {
    return yield* withLock(
      Effect.gen(function* () {
        const current = yield* loadHubUnlocked();
        if (current.enabled === enabled) {
          return current;
        }
        return yield* persistHubUnlocked({ ...current, enabled });
      }),
    );
  });

  const upsertMember = Effect.fn("CoordinatorStore.upsertMember")(function* (input: {
    readonly environmentId: EnvironmentId;
    readonly label: string;
    readonly tokenHash: string;
    readonly addedAt: string;
  }) {
    return yield* withLock(
      Effect.gen(function* () {
        const current = yield* loadHubUnlocked();
        const existing = current.members.find((m) => m.environmentId === input.environmentId);
        const nextMember: StoredCoordinatorMember = {
          environmentId: input.environmentId,
          label: input.label,
          tokenHash: input.tokenHash,
          addedAt: existing?.addedAt ?? input.addedAt,
          lastSeenAt: existing?.lastSeenAt ?? null,
        };
        const nextMembers = [
          ...current.members.filter((m) => m.environmentId !== input.environmentId),
          nextMember,
        ];
        yield* persistHubUnlocked({ ...current, members: nextMembers });
        return nextMember;
      }),
    );
  });

  const findMemberByToken = Effect.fn("CoordinatorStore.findMemberByToken")(function* (
    token: string,
  ) {
    return yield* withLock(
      Effect.gen(function* () {
        const current = yield* loadHubUnlocked();
        const candidateHash = hashCoordinatorMemberToken(token);
        const member =
          current.members.find((entry) => timingSafeHexEqual(entry.tokenHash, candidateHash)) ??
          null;
        return { hubEnabled: current.enabled, member };
      }),
    );
  });

  const revokeMember = Effect.fn("CoordinatorStore.revokeMember")(function* (
    environmentId: EnvironmentId,
  ) {
    return yield* withLock(
      Effect.gen(function* () {
        const current = yield* loadHubUnlocked();
        const nextMembers = current.members.filter((m) => m.environmentId !== environmentId);
        if (nextMembers.length === current.members.length) {
          return false;
        }
        yield* persistHubUnlocked({ ...current, members: nextMembers });
        return true;
      }),
    );
  });

  const touchMemberLastSeen = Effect.fn("CoordinatorStore.touchMemberLastSeen")(function* (
    environmentId: EnvironmentId,
    seenAt: string,
  ) {
    yield* withLock(
      Effect.gen(function* () {
        const current = yield* loadHubUnlocked();
        const index = current.members.findIndex((m) => m.environmentId === environmentId);
        if (index === -1) {
          return;
        }
        const nextMembers = current.members.map((member, idx) =>
          idx === index ? { ...member, lastSeenAt: seenAt } : member,
        );
        yield* persistHubUnlocked({ ...current, members: nextMembers });
      }),
    );
  });

  const listDevices = withLock(loadHubUnlocked()).pipe(
    Effect.map((hub) => hub.devices),
    Effect.withSpan("CoordinatorStore.listDevices"),
  );

  const upsertDevice = Effect.fn("CoordinatorStore.upsertDevice")(function* (
    input: CoordinatorDeviceRegistrationRequest & { readonly updatedAt: string },
  ) {
    return yield* withLock(
      Effect.gen(function* () {
        const current = yield* loadHubUnlocked();
        const existing = current.devices.find((d) => d.deviceId === input.deviceId);
        const nextDevice: StoredCoordinatorDevice = {
          deviceId: input.deviceId,
          label: input.label,
          platform: input.platform,
          bundleId: input.bundleId,
          apsEnvironment: input.apsEnvironment,
          pushToken: input.pushToken,
          activityPushToken: existing?.activityPushToken ?? null,
          remoteStartedAt: existing?.remoteStartedAt ?? null,
          lastAggregateJson: existing?.lastAggregateJson ?? null,
          lastLiveActivityDeliveryAt: existing?.lastLiveActivityDeliveryAt ?? null,
          preferences: input.preferences,
          updatedAt: input.updatedAt,
        };
        const nextDevices = [
          ...current.devices.filter((d) => d.deviceId !== input.deviceId),
          nextDevice,
        ];
        yield* persistHubUnlocked({ ...current, devices: nextDevices });
        return nextDevice;
      }),
    );
  });

  const removeDevice = Effect.fn("CoordinatorStore.removeDevice")(function* (deviceId: string) {
    return yield* withLock(
      Effect.gen(function* () {
        const current = yield* loadHubUnlocked();
        const nextDevices = current.devices.filter((d) => d.deviceId !== deviceId);
        if (nextDevices.length === current.devices.length) {
          return false;
        }
        yield* persistHubUnlocked({ ...current, devices: nextDevices });
        return true;
      }),
    );
  });

  const registerLiveActivity = Effect.fn("CoordinatorStore.registerLiveActivity")(function* (
    input: CoordinatorLiveActivityRegistrationRequest & {
      readonly defaultBundleId: string;
      readonly updatedAt: string;
    },
  ) {
    return yield* withLock(
      Effect.gen(function* () {
        const current = yield* loadHubUnlocked();
        const existing = current.devices.find((d) => d.deviceId === input.deviceId);
        const tokenChanged = (existing?.activityPushToken ?? null) !== input.activityPushToken;
        const nextDevice: StoredCoordinatorDevice = existing
          ? {
              ...existing,
              bundleId: input.bundleId ?? existing.bundleId,
              apsEnvironment: input.apsEnvironment ?? existing.apsEnvironment,
              activityPushToken: input.activityPushToken,
              remoteStartedAt:
                input.activityPushToken === null
                  ? null
                  : tokenChanged
                    ? input.updatedAt
                    : (existing.remoteStartedAt ?? input.updatedAt),
              lastAggregateJson:
                input.activityPushToken === null || tokenChanged
                  ? null
                  : existing.lastAggregateJson,
              updatedAt: input.updatedAt,
            }
          : {
              deviceId: input.deviceId,
              label: "iOS Device",
              platform: "ios",
              bundleId: input.bundleId ?? input.defaultBundleId,
              apsEnvironment: input.apsEnvironment ?? "production",
              pushToken: null,
              activityPushToken: input.activityPushToken,
              remoteStartedAt: input.activityPushToken === null ? null : input.updatedAt,
              lastAggregateJson: null,
              lastLiveActivityDeliveryAt: null,
              preferences: DEFAULT_PUSH_PREFERENCES,
              updatedAt: input.updatedAt,
            };
        const nextDevices = [
          ...current.devices.filter((d) => d.deviceId !== input.deviceId),
          nextDevice,
        ];
        yield* persistHubUnlocked({ ...current, devices: nextDevices });
        return nextDevice;
      }),
    );
  });

  const markLiveActivityDelivery = Effect.fn("CoordinatorStore.markLiveActivityDelivery")(
    function* (input: {
      readonly deviceId: string;
      readonly lastAggregateJson: string | null;
      readonly deliveredAt: string;
      readonly clearActivityToken?: boolean;
    }) {
      yield* withLock(
        Effect.gen(function* () {
          const current = yield* loadHubUnlocked();
          const index = current.devices.findIndex((d) => d.deviceId === input.deviceId);
          if (index === -1) {
            return;
          }
          const nextDevices = current.devices.map((device, idx) =>
            idx === index
              ? {
                  ...device,
                  lastAggregateJson: input.clearActivityToken ? null : input.lastAggregateJson,
                  lastLiveActivityDeliveryAt: input.deliveredAt,
                  ...(input.clearActivityToken
                    ? { activityPushToken: null, remoteStartedAt: null }
                    : {}),
                }
              : device,
          );
          yield* persistHubUnlocked({ ...current, devices: nextDevices });
        }),
      );
    },
  );

  const clearDeviceToken = Effect.fn("CoordinatorStore.clearDeviceToken")(function* (input: {
    readonly deviceId: string;
    readonly kind: "push" | "liveActivity";
  }) {
    yield* withLock(
      Effect.gen(function* () {
        const current = yield* loadHubUnlocked();
        const index = current.devices.findIndex((d) => d.deviceId === input.deviceId);
        if (index === -1) {
          return;
        }
        const nextDevices = current.devices.map((device, idx) => {
          if (idx !== index) {
            return device;
          }
          return input.kind === "push"
            ? { ...device, pushToken: null }
            : {
                ...device,
                activityPushToken: null,
                remoteStartedAt: null,
                lastAggregateJson: null,
              };
        });
        yield* persistHubUnlocked({ ...current, devices: nextDevices });
      }),
    );
  });

  const getUpstreamConfig = withLock(loadUpstreamConfigUnlocked()).pipe(
    Effect.withSpan("CoordinatorStore.getUpstreamConfig"),
  );

  const getUpstream = withLock(
    Effect.gen(function* () {
      const config = yield* loadUpstreamConfigUnlocked();
      if (config === null) {
        return null;
      }
      const rawSecret = yield* secretStore
        .get(MEMBER_TOKEN_SECRET_NAME)
        .pipe(
          Effect.mapError(
            (cause) => new CoordinatorStoreError({ operation: "read-secret", cause }),
          ),
        );
      if (Option.isNone(rawSecret)) {
        return null;
      }
      const memberToken = new TextDecoder().decode(rawSecret.value).trim();
      if (memberToken.length === 0) {
        return null;
      }
      return { config, memberToken };
    }),
  ).pipe(Effect.withSpan("CoordinatorStore.getUpstream"));

  const saveUpstream = Effect.fn("CoordinatorStore.saveUpstream")(function* (input: {
    readonly coordinatorEnvironmentId: EnvironmentId;
    readonly coordinatorLabel: string;
    readonly coordinatorUrl: string;
    readonly memberToken: string;
    readonly status: CoordinatorUpstreamStatus;
    readonly lastSyncedAt: string | null;
    readonly lastError: string | null;
  }) {
    return yield* withLock(
      Effect.gen(function* () {
        yield* secretStore
          .set(MEMBER_TOKEN_SECRET_NAME, new TextEncoder().encode(input.memberToken))
          .pipe(
            Effect.mapError(
              (cause) => new CoordinatorStoreError({ operation: "write-secret", cause }),
            ),
          );
        const config: StoredCoordinatorUpstreamConfig = {
          coordinatorEnvironmentId: input.coordinatorEnvironmentId,
          coordinatorLabel: input.coordinatorLabel,
          coordinatorUrl: input.coordinatorUrl,
          status: input.status,
          lastSyncedAt: input.lastSyncedAt,
          lastError: input.lastError,
        };
        return yield* persistUpstreamConfigUnlocked(config);
      }),
    );
  });

  const clearUpstream = withLock(
    Effect.gen(function* () {
      yield* fileSystem
        .remove(upstreamPath)
        .pipe(
          Effect.catch((cause) =>
            cause.reason._tag === "NotFound"
              ? Effect.void
              : Effect.fail(new CoordinatorStoreError({ operation: "clear-upstream", cause })),
          ),
        );
      cachedUpstream = null;
      yield* secretStore
        .remove(MEMBER_TOKEN_SECRET_NAME)
        .pipe(
          Effect.mapError(
            (cause) => new CoordinatorStoreError({ operation: "remove-secret", cause }),
          ),
        );
    }),
  ).pipe(Effect.withSpan("CoordinatorStore.clearUpstream"));

  const recordUpstreamSyncOutcome = Effect.fn("CoordinatorStore.recordUpstreamSyncOutcome")(
    function* (input: {
      readonly status: CoordinatorUpstreamStatus;
      readonly lastSyncedAt?: string | null;
      readonly lastError: string | null;
    }) {
      yield* withLock(
        Effect.gen(function* () {
          const current = yield* loadUpstreamConfigUnlocked();
          if (current === null) {
            return;
          }
          yield* persistUpstreamConfigUnlocked({
            ...current,
            status: input.status,
            lastSyncedAt:
              input.lastSyncedAt !== undefined ? input.lastSyncedAt : current.lastSyncedAt,
            lastError: input.lastError,
          });
        }),
      );
    },
  );

  const getApnsRelayConfig = withLock(loadApnsRelayConfigUnlocked()).pipe(
    Effect.withSpan("CoordinatorStore.getApnsRelayConfig"),
  );

  const getApnsRelay = withLock(
    Effect.gen(function* () {
      const config = yield* loadApnsRelayConfigUnlocked();
      if (config === null) {
        return null;
      }
      const rawSecret = yield* secretStore
        .get(APNS_RELAY_TOKEN_SECRET_NAME)
        .pipe(
          Effect.mapError(
            (cause) => new CoordinatorStoreError({ operation: "read-secret", cause }),
          ),
        );
      if (Option.isNone(rawSecret)) {
        return null;
      }
      const token = new TextDecoder().decode(rawSecret.value).trim();
      if (token.length === 0) {
        return null;
      }
      return { config, token };
    }),
  ).pipe(Effect.withSpan("CoordinatorStore.getApnsRelay"));

  const saveApnsRelay = Effect.fn("CoordinatorStore.saveApnsRelay")(function* (input: {
    readonly url: string;
    readonly token: string;
    readonly updatedAt: string;
  }) {
    return yield* withLock(
      Effect.gen(function* () {
        yield* secretStore
          .set(APNS_RELAY_TOKEN_SECRET_NAME, new TextEncoder().encode(input.token))
          .pipe(
            Effect.mapError(
              (cause) => new CoordinatorStoreError({ operation: "write-secret", cause }),
            ),
          );
        const config: StoredCoordinatorApnsRelayConfig = {
          url: input.url,
          updatedAt: input.updatedAt,
        };
        return yield* persistApnsRelayConfigUnlocked(config);
      }),
    );
  });

  const clearApnsRelay = withLock(
    Effect.gen(function* () {
      yield* fileSystem
        .remove(apnsRelayPath)
        .pipe(
          Effect.catch((cause) =>
            cause.reason._tag === "NotFound"
              ? Effect.void
              : Effect.fail(new CoordinatorStoreError({ operation: "clear-apns-relay", cause })),
          ),
        );
      cachedApnsRelay = null;
      yield* secretStore
        .remove(APNS_RELAY_TOKEN_SECRET_NAME)
        .pipe(
          Effect.mapError(
            (cause) => new CoordinatorStoreError({ operation: "remove-secret", cause }),
          ),
        );
    }),
  ).pipe(Effect.withSpan("CoordinatorStore.clearApnsRelay"));

  return CoordinatorStore.of({
    getHubConfig,
    setHubEnabled,
    upsertMember,
    findMemberByToken,
    revokeMember,
    touchMemberLastSeen,
    listDevices,
    upsertDevice,
    removeDevice,
    registerLiveActivity,
    markLiveActivityDelivery,
    clearDeviceToken,
    getUpstreamConfig,
    getUpstream,
    saveUpstream,
    clearUpstream,
    recordUpstreamSyncOutcome,
    getApnsRelayConfig,
    getApnsRelay,
    saveApnsRelay,
    clearApnsRelay,
  });
});

export const layer = Layer.effect(CoordinatorStore, make);
