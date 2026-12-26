import { beforeEach, describe, expect, it } from "vite-plus/test";

import {
  collectRelayTokens,
  handlePushRelayRequest,
  isTopicAllowed,
  parseRelayTokens,
  resetPushRelayCachesForTest,
  type PushRelayEnv,
} from "./worker.ts";

function bytesToPem(bytes: Uint8Array, label: string): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  const base64 = btoa(binary);
  const lines = base64.match(/.{1,64}/g) ?? [];
  return `-----BEGIN ${label}-----\n${lines.join("\n")}\n-----END ${label}-----`;
}

function base64UrlToBytes(value: string): Uint8Array<ArrayBuffer> {
  const padded =
    value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (value.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

const keyPair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
  "sign",
  "verify",
]);
const TEST_PRIVATE_KEY_PEM = bytesToPem(
  new Uint8Array(await crypto.subtle.exportKey("pkcs8", keyPair.privateKey)),
  "PRIVATE KEY",
);

function makeEnv(overrides: Partial<PushRelayEnv> = {}): PushRelayEnv {
  return {
    APNS_TEAM_ID: "R67KRJS7KF",
    APNS_KEY_ID: "2HZ5TWKZV5",
    APNS_PRIVATE_KEY: TEST_PRIVATE_KEY_PEM,
    PUSH_RELAY_TOKENS: JSON.stringify({
      carlos: "secret-carlos-token",
      brother: "secret-brother-token",
    }),
    ALLOWED_BUNDLE_IDS: "xyz.carlosdp.wade,xyz.carlosdp.wade.dev",
    ...overrides,
  };
}

describe("wade-push-relay worker", () => {
  beforeEach(() => {
    resetPushRelayCachesForTest();
  });

  it("parses JSON, comma-separated, and per-client relay token maps", () => {
    const jsonMap = parseRelayTokens('{"carlos":"tok1","brother":"tok2"}');
    expect(jsonMap.get("carlos")).toBe("tok1");
    expect(jsonMap.get("brother")).toBe("tok2");

    const csvMap = parseRelayTokens("carlos:tokA, brother:tokB");
    expect(csvMap.get("carlos")).toBe("tokA");
    expect(csvMap.get("brother")).toBe("tokB");

    const envMap = collectRelayTokens({
      PUSH_RELAY_TOKENS: '{"carlos":"tok1"}',
      PUSH_RELAY_TOKEN_BROTHER: "tok-brother",
      UNRELATED_SECRET: "ignored",
    });
    expect(envMap.get("carlos")).toBe("tok1");
    expect(envMap.get("brother")).toBe("tok-brother");
    expect(envMap.size).toBe(2);
  });

  it("enforces allowed bundle IDs for alert and liveactivity topics", () => {
    const allowed = ["xyz.carlosdp.wade", "xyz.carlosdp.wade.dev"];
    expect(isTopicAllowed("alert", "xyz.carlosdp.wade", allowed)).toBe(true);
    expect(isTopicAllowed("alert", "com.evil.app", allowed)).toBe(false);
    expect(
      isTopicAllowed("liveactivity", "xyz.carlosdp.wade.push-type.liveactivity", allowed),
    ).toBe(true);
    expect(isTopicAllowed("liveactivity", "xyz.carlosdp.wade", allowed)).toBe(false);
    expect(isTopicAllowed("liveactivity", "com.evil.app.push-type.liveactivity", allowed)).toBe(
      false,
    );
  });

  it("serves health and setup pages without auth", async () => {
    const health = await handlePushRelayRequest(
      new Request("https://push.carlosdp.xyz/health"),
      makeEnv(),
    );
    expect(health.status).toBe(200);
    expect(await health.json()).toEqual({ ok: true, apnsConfigured: true });

    const setup = await handlePushRelayRequest(
      new Request("https://push.carlosdp.xyz/setup"),
      makeEnv(),
    );
    expect(setup.status).toBe(200);
    const html = await setup.text();
    expect(html).toMatch(/t3code:\/\/push-relay\?/);
    expect(html).toMatch(/wade:\/\/push-relay\?/);
  });

  it("authenticates /v1/auth/check with valid tokens and rejects invalid tokens", async () => {
    const unauthorized = await handlePushRelayRequest(
      new Request("https://push.carlosdp.xyz/v1/auth/check", {
        headers: { authorization: "Bearer wrong-token" },
      }),
      makeEnv(),
    );
    expect(unauthorized.status).toBe(401);

    const authorized = await handlePushRelayRequest(
      new Request("https://push.carlosdp.xyz/v1/auth/check", {
        headers: { authorization: "Bearer secret-brother-token" },
      }),
      makeEnv(),
    );
    expect(authorized.status).toBe(200);
    expect(await authorized.json()).toEqual({
      ok: true,
      client: "brother",
      allowedBundleIds: ["xyz.carlosdp.wade", "xyz.carlosdp.wade.dev"],
    });

    const perSecretAuthorized = await handlePushRelayRequest(
      new Request("https://push.carlosdp.xyz/v1/auth/check", {
        headers: { authorization: "Bearer standalone-secret" },
      }),
      makeEnv({ PUSH_RELAY_TOKENS: undefined, PUSH_RELAY_TOKEN_ALICE: "standalone-secret" }),
    );
    expect(perSecretAuthorized.status).toBe(200);
    expect(await perSecretAuthorized.json()).toEqual({
      ok: true,
      client: "alice",
      allowedBundleIds: ["xyz.carlosdp.wade", "xyz.carlosdp.wade.dev"],
    });
  });

  it("signs an ES256 APNs JWT, forwards to Apple, and returns delivery status", async () => {
    const captured: Array<{ url: string; init?: RequestInit }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      captured.push({ url: String(input), init });
      return new Response("", { status: 200, headers: { "apns-id": "apns-uuid-123" } });
    };

    const res = await handlePushRelayRequest(
      new Request("https://push.carlosdp.xyz/v1/apns/send", {
        method: "POST",
        headers: {
          authorization: "Bearer secret-carlos-token",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          token: "a".repeat(64),
          environment: "production",
          pushType: "alert",
          topic: "xyz.carlosdp.wade",
          priority: "10",
          payload: { aps: { alert: { title: "Done", body: "Ready" } } },
        }),
      }),
      makeEnv(),
      mockFetch,
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ok: true,
      status: 200,
      apnsId: "apns-uuid-123",
    });

    expect(captured).toHaveLength(1);
    expect(captured[0]!.url).toBe(`https://api.push.apple.com/3/device/${"a".repeat(64)}`);
    const headers = captured[0]!.init?.headers as Record<string, string>;
    expect(headers["apns-push-type"]).toBe("alert");
    expect(headers["apns-topic"]).toBe("xyz.carlosdp.wade");
    expect(headers["apns-priority"]).toBe("10");

    // Verify ES256 JWT signature against the matching EC public key.
    const auth = headers.authorization;
    expect(auth?.startsWith("bearer ")).toBe(true);
    const jwt = auth!.slice("bearer ".length);
    const [encodedHeader, encodedPayload, encodedSig] = jwt.split(".");
    expect(encodedHeader && encodedPayload && encodedSig).toBeTruthy();
    const decoder = new TextDecoder();
    const header = JSON.parse(decoder.decode(base64UrlToBytes(encodedHeader!)));
    const payload = JSON.parse(decoder.decode(base64UrlToBytes(encodedPayload!)));
    expect(header).toEqual({ alg: "ES256", kid: "2HZ5TWKZV5" });
    expect(payload.iss).toBe("R67KRJS7KF");
    expect(typeof payload.iat).toBe("number");

    const verified = await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      keyPair.publicKey,
      base64UrlToBytes(encodedSig!),
      new TextEncoder().encode(`${encodedHeader}.${encodedPayload}`),
    );
    expect(verified).toBe(true);
  });

  it("rejects disallowed APNs topics and forwards Apple error reasons cleanly", async () => {
    const disallowed = await handlePushRelayRequest(
      new Request("https://push.carlosdp.xyz/v1/apns/send", {
        method: "POST",
        headers: {
          authorization: "Bearer secret-carlos-token",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          token: "b".repeat(64),
          environment: "sandbox",
          pushType: "alert",
          topic: "com.other.bundle",
          priority: "10",
          payload: { aps: { alert: "hi" } },
        }),
      }),
      makeEnv(),
    );
    expect(disallowed.status).toBe(403);

    const appleErrorFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ reason: "Unregistered" }), {
        status: 410,
        headers: { "apns-id": "apns-gone-1" },
      });

    const gone = await handlePushRelayRequest(
      new Request("https://push.carlosdp.xyz/v1/apns/send", {
        method: "POST",
        headers: {
          authorization: "Bearer secret-brother-token",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          token: "c".repeat(64),
          environment: "production",
          pushType: "liveactivity",
          topic: "xyz.carlosdp.wade.push-type.liveactivity",
          priority: "5",
          payload: { aps: { event: "update" } },
        }),
      }),
      makeEnv(),
      appleErrorFetch,
    );
    expect(gone.status).toBe(200);
    expect(await gone.json()).toEqual({
      ok: false,
      status: 410,
      reason: "Unregistered",
      apnsId: "apns-gone-1",
    });
  });
});
