// oxlint-disable effecttsgo/node-builtin-import -- Tests generate EC P-256 keys and run a local HTTP/2 mock APNs server.
import * as NodeCrypto from "node:crypto";
import * as NodeHttp2 from "node:http2";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { AgentActivityAggregateState } from "@t3tools/shared/agentAwareness";
import { leadAvatar } from "@t3tools/shared/leadAvatar";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";

import * as CoordinatorApnsClient from "./CoordinatorApnsClient.ts";

const envId = EnvironmentId.make("env-coordinator-1");
const threadId = ThreadId.make("thread-1");

function makeEcKeyPair() {
  return NodeCrypto.generateKeyPairSync("ec", {
    namedCurve: "prime256v1",
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
}

function makeAggregate(
  overrides?: Partial<AgentActivityAggregateState>,
): AgentActivityAggregateState {
  return {
    title: "Wade",
    subtitle: "Agent work in progress",
    activeCount: 1,
    updatedAt: "2026-10-18T10:00:00.000Z",
    activities: [
      {
        environmentId: envId,
        threadId,
        projectTitle: "wade",
        threadTitle: "Build coordinator",
        modelTitle: "gpt-5.4",
        phase: "running",
        status: "Working",
        updatedAt: "2026-10-18T10:00:00.000Z",
        deepLink: `/threads/${envId}/${threadId}`,
      },
    ],
    ...overrides,
  };
}

it.effect("signs verifiable ES256 APNs provider JWTs using IEEE-P1363 encoding", () =>
  Effect.sync(() => {
    const { publicKey, privateKey } = makeEcKeyPair();
    const jwt = CoordinatorApnsClient.signApnsProviderJwt({
      teamId: "TEAM123456",
      keyId: "KEY1234567",
      privateKey,
      issuedAtSeconds: 1_760_000_000,
    });
    const parts = jwt.split(".");
    expect(parts).toHaveLength(3);

    const [headerB64, payloadB64, sigB64] = parts;
    const header = JSON.parse(Buffer.from(headerB64!, "base64url").toString("utf8"));
    const payload = JSON.parse(Buffer.from(payloadB64!, "base64url").toString("utf8"));
    expect(header).toEqual({ alg: "ES256", kid: "KEY1234567" });
    expect(payload).toEqual({ iss: "TEAM123456", iat: 1_760_000_000 });

    const valid = NodeCrypto.verify(
      "sha256",
      Buffer.from(`${headerB64}.${payloadB64}`, "utf8"),
      { key: publicKey, dsaEncoding: "ieee-p1363" },
      Buffer.from(sigB64!, "base64url"),
    );
    expect(valid).toBe(true);
  }),
);

it.effect("loads APNs credentials from inline PEM, PEM file path, and respects APNS_ENABLED", () =>
  Effect.gen(function* () {
    const { privateKey } = makeEcKeyPair();
    const escapedPem = privateKey.replace(/\n/g, "\\n");

    // Disabled explicitly.
    const disabled = yield* CoordinatorApnsClient.makeWithOptions({
      env: {
        T3CODE_APNS_ENABLED: "false",
        T3CODE_APNS_TEAM_ID: "TEAM1",
        T3CODE_APNS_KEY_ID: "KEY1",
        T3CODE_APNS_PRIVATE_KEY: escapedPem,
      },
    });
    expect(disabled.isConfigured).toBe(false);
    const notConfiguredResult = yield* disabled.sendNotification({
      token: "tok-1",
      apsEnvironment: "sandbox",
      title: "Hello",
      body: "World",
      environmentId: envId,
      threadId,
      deepLink: `/threads/${envId}/${threadId}`,
    });
    expect(notConfiguredResult).toEqual({
      ok: false,
      status: 0,
      reason: "ApnsNotConfigured",
      apnsId: null,
    });

    // Inline PEM with escaped newlines & default bundle ID.
    const inlineClient = yield* CoordinatorApnsClient.makeWithOptions({
      env: {
        APNS_TEAM_ID: "TEAM1",
        APNS_KEY_ID: "KEY1",
        APNS_PRIVATE_KEY: escapedPem,
      },
    });
    expect(inlineClient.isConfigured).toBe(true);
    expect(inlineClient.defaultBundleId).toBe("xyz.carlosdp.wade");

    // File path PEM via FileSystem + custom bundle ID.
    const fsLayer = FileSystem.layerNoop({
      readFileString: (filePath) =>
        filePath === "/secrets/apns.p8"
          ? Effect.succeed(privateKey)
          : Effect.die("unexpected path"),
    });
    const fileClient = yield* CoordinatorApnsClient.makeWithOptions({
      env: {
        T3CODE_APNS_TEAM_ID: "TEAM2",
        T3CODE_APNS_KEY_ID: "KEY2",
        T3CODE_APNS_PRIVATE_KEY_PATH: "/secrets/apns.p8",
        T3CODE_APNS_BUNDLE_ID: "com.example.custom",
      },
    }).pipe(Effect.provide(fsLayer));
    expect(fileClient.isConfigured).toBe(true);
    expect(fileClient.defaultBundleId).toBe("com.example.custom");
  }).pipe(Effect.provide(FileSystem.layerNoop({}))),
);

it.effect("builds Expo-compatible alert payloads and fits Live Activity payloads within 4 KB", () =>
  Effect.sync(() => {
    const alertPayload = CoordinatorApnsClient.buildApnsNotificationPayload({
      title: "Build coordinator",
      body: "Approval: wade",
      environmentId: envId,
      threadId,
      deepLink: `/threads/${envId}/${threadId}`,
    });
    expect(alertPayload).toEqual({
      aps: {
        alert: { title: "Build coordinator", body: "Approval: wade" },
        sound: "default",
        "mutable-content": 1,
        "thread-id": `${envId}/${threadId}`,
      },
      body: {
        environmentId: envId,
        leadAvatar: 21,
        threadId,
        deepLink: `/threads/${envId}/${threadId}`,
      },
    });

    const unsafeLinkPayload = CoordinatorApnsClient.buildApnsNotificationPayload({
      title: "Test",
      body: "Body",
      environmentId: envId,
      threadId,
      deepLink: "https://evil.example/phish",
    });
    expect(unsafeLinkPayload.body.deepLink).toBe("/");

    // Silent update uses priority 5 and stale-date +10m.
    const silentUpdate = CoordinatorApnsClient.buildApnsLiveActivityRequest({
      event: "update",
      state: makeAggregate(),
      nowEpochSeconds: 1000,
    });
    expect(silentUpdate.priority).toBe("5");
    expect(silentUpdate.payload.aps).toMatchObject({ "stale-date": 1600 });
    expect("alert" in silentUpdate.payload.aps).toBe(false);

    // Alert update uses priority 10 and includes aps.alert.
    const alertUpdate = CoordinatorApnsClient.buildApnsLiveActivityRequest({
      event: "update",
      state: makeAggregate(),
      alert: { title: "Build coordinator", body: "Approval: wade" },
      nowEpochSeconds: 1000,
    });
    expect(alertUpdate.priority).toBe("10");
    expect(alertUpdate.payload.aps).toMatchObject({
      alert: { title: "Build coordinator", body: "Approval: wade", sound: "default" },
    });

    // End with state (+5m) vs contentless end (+15s).
    const endWithState = CoordinatorApnsClient.buildApnsLiveActivityRequest({
      event: "end",
      state: makeAggregate({ activeCount: 0 }),
      nowEpochSeconds: 1000,
    });
    expect(endWithState.priority).toBe("10");
    expect(endWithState.payload.aps).toMatchObject({ "dismissal-date": 1300 });

    const contentlessEnd = CoordinatorApnsClient.buildApnsLiveActivityRequest({
      event: "end",
      state: null,
      nowEpochSeconds: 1000,
    });
    expect(contentlessEnd.priority).toBe("10");
    expect(contentlessEnd.payload.aps).toMatchObject({ "dismissal-date": 1015 });
    expect("content-state" in contentlessEnd.payload.aps).toBe(false);

    // 4 KB UTF-8 fitting for huge multibyte rows.
    const hugeTitle = "🔥日本語テスト".repeat(60);
    const oversizedState = makeAggregate({
      activeCount: 10,
      activities: Array.from({ length: 10 }, (_, idx) => ({
        environmentId: envId,
        threadId: ThreadId.make(`thread-${"a".repeat(80)}-${idx}`),
        projectTitle: hugeTitle,
        threadTitle: hugeTitle,
        modelTitle: hugeTitle,
        phase: "running" as const,
        status: "Working",
        updatedAt: "2026-10-18T10:00:00.000Z",
        deepLink: `/threads/${envId}/thread-${"a".repeat(80)}-${idx}`,
      })),
    });
    const fitted = CoordinatorApnsClient.buildApnsLiveActivityRequest({
      event: "update",
      state: oversizedState,
      alert: { title: hugeTitle, body: hugeTitle },
      nowEpochSeconds: 2000,
    });
    expect(Buffer.byteLength(fitted.payloadJson, "utf8")).toBeLessThanOrEqual(4096);
    const props = JSON.parse(fitted.payload.aps["content-state"]!.props);
    expect(props.activities).toHaveLength(10);
    expect(props.activities[0].deepLink).toBe(oversizedState.activities[0]!.deepLink);
    for (const [index, row] of oversizedState.activities.entries()) {
      expect(props.activities[index]).toMatchObject({
        leadAvatar: leadAvatar(row.threadId),
        phase: "running",
        threadTitle: expect.stringContaining("🔥"),
      });
    }
  }),
);

it.effect("identifies permanent APNs token failures accurately", () =>
  Effect.sync(() => {
    expect(
      CoordinatorApnsClient.isPermanentApnsTokenFailure({ ok: true, status: 200, apnsId: "1" }),
    ).toBe(false);
    expect(
      CoordinatorApnsClient.isPermanentApnsTokenFailure({
        ok: false,
        status: 410,
        reason: "Unregistered",
        apnsId: null,
      }),
    ).toBe(true);
    expect(
      CoordinatorApnsClient.isPermanentApnsTokenFailure({
        ok: false,
        status: 400,
        reason: "BadDeviceToken",
        apnsId: null,
      }),
    ).toBe(true);
    expect(
      CoordinatorApnsClient.isPermanentApnsTokenFailure({
        ok: false,
        status: 400,
        reason: "DeviceTokenNotForTopic",
        apnsId: null,
      }),
    ).toBe(true);
    expect(
      CoordinatorApnsClient.isPermanentApnsTokenFailure({
        ok: false,
        status: 400,
        reason: "PayloadTooLarge",
        apnsId: null,
      }),
    ).toBe(false);
    expect(
      CoordinatorApnsClient.isPermanentApnsTokenFailure({
        ok: false,
        status: 403,
        reason: "ExpiredProviderToken",
        apnsId: null,
      }),
    ).toBe(false);
  }),
);

it.effect(
  "sends HTTP/2 notifications & Live Activities and retries on 403 ExpiredProviderToken",
  () =>
    Effect.gen(function* () {
      const { publicKey, privateKey } = makeEcKeyPair();
      const received: Array<{
        readonly path: string;
        readonly pushType: string;
        readonly topic: string;
        readonly priority: string;
        readonly auth: string;
        readonly body: unknown;
      }> = [];
      let expireNext = true;

      const server = yield* Effect.acquireRelease(
        Effect.callback<NodeHttp2.Http2Server>((resume) => {
          const srv = NodeHttp2.createServer();
          srv.on("stream", (stream, headers) => {
            const chunks: Buffer[] = [];
            stream.on("data", (chunk: Buffer) => chunks.push(chunk));
            stream.on("end", () => {
              const rawBody = Buffer.concat(chunks).toString("utf8");
              const auth = String(headers.authorization ?? "");
              received.push({
                path: String(headers[":path"] ?? ""),
                pushType: String(headers["apns-push-type"] ?? ""),
                topic: String(headers["apns-topic"] ?? ""),
                priority: String(headers["apns-priority"] ?? ""),
                auth,
                body: JSON.parse(rawBody),
              });

              if (expireNext) {
                expireNext = false;
                stream.respond({ ":status": 403, "content-type": "application/json" });
                stream.end(JSON.stringify({ reason: "ExpiredProviderToken" }));
                return;
              }
              stream.respond({ ":status": 200, "apns-id": "apns-msg-42" });
              stream.end();
            });
          });
          srv.listen(0, "127.0.0.1", () => resume(Effect.succeed(srv)));
        }),
        (srv) =>
          Effect.callback<void>((resume) => {
            srv.close(() => resume(Effect.void));
          }),
      );

      const address = server.address();
      if (!address || typeof address === "string") {
        throw new Error("Expected numeric port from local HTTP/2 server");
      }
      const authority = `http://127.0.0.1:${address.port}`;

      yield* TestClock.setTime(1_760_000_000_000);

      const client = yield* CoordinatorApnsClient.makeWithOptions({
        env: {
          T3CODE_APNS_TEAM_ID: "TEAM_H2",
          T3CODE_APNS_KEY_ID: "KEY_H2",
          T3CODE_APNS_PRIVATE_KEY: privateKey,
          T3CODE_APNS_BUNDLE_ID: "xyz.carlosdp.wade",
        },
        authorityByEnvironment: {
          sandbox: authority,
          production: authority,
        },
      });

      const notifResult = yield* client.sendNotification({
        token: "device-token-abc",
        apsEnvironment: "sandbox",
        title: "Approval needed",
        body: "Approval: wade",
        environmentId: envId,
        threadId,
        deepLink: `/threads/${envId}/${threadId}`,
      });
      expect(notifResult).toEqual({
        ok: true,
        status: 200,
        apnsId: "apns-msg-42",
      });
      // First attempt returned 403 ExpiredProviderToken; retry succeeded.
      expect(received).toHaveLength(2);
      expect(received[1]?.pushType).toBe("alert");
      expect(received[1]?.topic).toBe("xyz.carlosdp.wade");
      expect(received[1]?.priority).toBe("10");

      // Verify JWT signature on the wire.
      const bearerJwt = received[1]!.auth.replace(/^bearer\s+/i, "");
      const [h, p, s] = bearerJwt.split(".");
      expect(
        NodeCrypto.verify(
          "sha256",
          Buffer.from(`${h}.${p}`, "utf8"),
          { key: publicKey, dsaEncoding: "ieee-p1363" },
          Buffer.from(s!, "base64url"),
        ),
      ).toBe(true);

      const laResult = yield* client.sendLiveActivity({
        token: "la-token-xyz",
        apsEnvironment: "production",
        event: "update",
        state: makeAggregate(),
        alert: null,
      });
      expect(laResult.ok).toBe(true);
      expect(received).toHaveLength(3);
      expect(received[2]?.pushType).toBe("liveactivity");
      expect(received[2]?.topic).toBe("xyz.carlosdp.wade.push-type.liveactivity");
      expect(received[2]?.priority).toBe("5");
    }).pipe(Effect.provide(Layer.mergeAll(NodeServices.layer))),
);

it.effect("dispatches notifications and Live Activities through a push relay", () =>
  Effect.gen(function* () {
    const requests: Array<{
      readonly url: string;
      readonly auth: string | null;
      readonly body: Record<string, unknown>;
    }> = [];
    let nextResponse = () =>
      new Response(JSON.stringify({ ok: true, status: 200, apnsId: "relay-apns-1" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });

    const fetchImpl: typeof fetch = async (input, init) => {
      const headers = new Headers(init?.headers);
      requests.push({
        url: typeof input === "string" ? input : input.toString(),
        auth: headers.get("authorization"),
        body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
      });
      return nextResponse();
    };

    const client = yield* CoordinatorApnsClient.makeWithOptions({
      env: {
        T3CODE_APNS_RELAY_URL: "https://push.carlosdp.xyz/setup",
        T3CODE_APNS_RELAY_TOKEN: "env-relay-token",
      },
      fetchImpl,
    });

    expect(client.isConfigured).toBe(true);
    expect(client.hasLocalCredentials).toBe(false);
    expect(client.envRelayUrl).toBe("https://push.carlosdp.xyz");

    const envResult = yield* client.sendNotification({
      token: "abcdef1234567890abcdef1234567890",
      apsEnvironment: "production",
      title: "Approval needed",
      body: "Approval: wade",
      environmentId: envId,
      threadId,
      deepLink: `/threads/${envId}/${threadId}`,
    });
    expect(envResult).toEqual({ ok: true, status: 200, apnsId: "relay-apns-1" });
    expect(requests[0]).toMatchObject({
      url: "https://push.carlosdp.xyz/v1/apns/send",
      auth: "Bearer env-relay-token",
      body: {
        token: "abcdef1234567890abcdef1234567890",
        environment: "production",
        pushType: "alert",
        topic: "xyz.carlosdp.wade",
        priority: "10",
      },
    });

    // Runtime relay overrides env relay and passes through Apple 410 Unregistered cleanly.
    nextResponse = () =>
      new Response(
        JSON.stringify({ ok: false, status: 410, reason: "Unregistered", apnsId: "relay-apns-2" }),
        { status: 200, headers: { "content-type": "application/json" } },
      );

    const runtimeResult = yield* client.sendLiveActivity({
      token: "deadbeef12345678deadbeef12345678",
      apsEnvironment: "sandbox",
      event: "update",
      state: makeAggregate(),
      alert: null,
      relay: { url: "https://custom.relay.example", token: "runtime-token" },
    });
    expect(runtimeResult).toEqual({
      ok: false,
      status: 410,
      reason: "Unregistered",
      apnsId: "relay-apns-2",
    });
    expect(CoordinatorApnsClient.isPermanentApnsTokenFailure(runtimeResult)).toBe(true);
    expect(requests[1]).toMatchObject({
      url: "https://custom.relay.example/v1/apns/send",
      auth: "Bearer runtime-token",
      body: {
        environment: "sandbox",
        pushType: "liveactivity",
        topic: "xyz.carlosdp.wade.push-type.liveactivity",
        priority: "5",
      },
    });
  }).pipe(Effect.provide(FileSystem.layerNoop({}))),
);
