export interface PushRelayEnv {
  readonly APNS_TEAM_ID?: string;
  readonly APNS_KEY_ID?: string;
  readonly APNS_PRIVATE_KEY?: string;
  readonly PUSH_RELAY_TOKENS?: string;
  readonly ALLOWED_BUNDLE_IDS?: string;
  readonly APNS_PRODUCTION_AUTHORITY?: string;
  readonly APNS_SANDBOX_AUTHORITY?: string;
  readonly [key: string]: string | undefined;
}

export interface ApnsRelaySendRequest {
  readonly token: string;
  readonly environment: "production" | "sandbox";
  readonly pushType: "alert" | "liveactivity";
  readonly topic: string;
  readonly priority: "5" | "10";
  readonly payload: Record<string, unknown>;
}

export interface ApnsRelayDeliveryResult {
  readonly ok: boolean;
  readonly status: number;
  readonly reason?: string;
  readonly apnsId: string | null;
}

const DEFAULT_ALLOWED_BUNDLE_IDS = [
  "xyz.carlosdp.wade",
  "xyz.carlosdp.wade.dev",
  "xyz.carlosdp.wade.preview",
] as const;

const APNS_PRODUCTION_AUTHORITY = "https://api.push.apple.com";
const APNS_SANDBOX_AUTHORITY = "https://api.sandbox.push.apple.com";
const JWT_CACHE_TTL_MS = 45 * 60_000;
const MAX_PAYLOAD_BYTES = 8 * 1024;
const APNS_TOKEN_PATTERN = /^[0-9a-fA-F]{32,512}$/;

const textEncoder = new TextEncoder();

interface CachedSigningKey {
  readonly fingerprint: string;
  readonly key: CryptoKey;
}

interface CachedJwt {
  readonly cacheKey: string;
  readonly token: string;
  readonly issuedAtMs: number;
}

let cachedSigningKey: CachedSigningKey | null = null;
let cachedJwt: CachedJwt | null = null;

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlEncodeJson(value: unknown): string {
  return base64UrlEncode(textEncoder.encode(JSON.stringify(value)));
}

function pemToDerBytes(pem: string): Uint8Array<ArrayBuffer> {
  const normalized = pem.replace(/\\n/g, "\n").trim();
  const base64 = normalized
    .replace(/-----BEGIN [^-]+-----/g, "")
    .replace(/-----END [^-]+-----/g, "")
    .replace(/\s+/g, "");
  if (base64.length === 0) {
    throw new Error("APNs private key PEM is empty.");
  }
  const binary = atob(base64);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function sha256Bytes(value: string): Promise<Uint8Array> {
  const digest = await crypto.subtle.digest("SHA-256", textEncoder.encode(value));
  return new Uint8Array(digest);
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i]! ^ b[i]!;
  }
  return diff === 0;
}

export function parseAllowedBundleIds(raw: string | undefined): ReadonlyArray<string> {
  const parsed = (raw ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
  return parsed.length > 0 ? parsed : DEFAULT_ALLOWED_BUNDLE_IDS;
}

export function parseRelayTokens(raw: string | undefined): ReadonlyMap<string, string> {
  const tokens = new Map<string, string>();
  const trimmed = raw?.trim() ?? "";
  if (trimmed.length === 0) {
    return tokens;
  }
  if (trimmed.startsWith("{")) {
    const parsed = JSON.parse(trimmed) as unknown;
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return tokens;
    }
    for (const [label, secret] of Object.entries(parsed)) {
      const cleanLabel = label.trim();
      const cleanSecret = typeof secret === "string" ? secret.trim() : "";
      if (cleanLabel.length > 0 && cleanSecret.length > 0) {
        tokens.set(cleanLabel, cleanSecret);
      }
    }
    return tokens;
  }

  for (const [index, part] of trimmed.split(",").entries()) {
    const item = part.trim();
    if (item.length === 0) continue;
    const sep = item.indexOf(":");
    if (sep > 0) {
      const label = item.slice(0, sep).trim();
      const secret = item.slice(sep + 1).trim();
      if (label.length > 0 && secret.length > 0) {
        tokens.set(label, secret);
      }
    } else {
      tokens.set(`client-${index + 1}`, item);
    }
  }
  return tokens;
}

const PUSH_RELAY_TOKEN_SECRET_PREFIX = "PUSH_RELAY_TOKEN_";

export function collectRelayTokens(env: PushRelayEnv): ReadonlyMap<string, string> {
  const tokens = new Map<string, string>();
  try {
    for (const [label, secret] of parseRelayTokens(env.PUSH_RELAY_TOKENS)) {
      tokens.set(label, secret);
    }
  } catch {
    // Keep scanning per-client secrets even if PUSH_RELAY_TOKENS is malformed.
  }
  for (const [key, value] of Object.entries(env)) {
    if (!key.startsWith(PUSH_RELAY_TOKEN_SECRET_PREFIX) || typeof value !== "string") {
      continue;
    }
    const label = key.slice(PUSH_RELAY_TOKEN_SECRET_PREFIX.length).trim().toLowerCase();
    const secret = value.trim();
    if (label.length > 0 && secret.length > 0) {
      tokens.set(label, secret);
    }
  }
  return tokens;
}

async function authenticateBearer(
  authorizationHeader: string | null,
  env: PushRelayEnv,
): Promise<string | null> {
  if (!authorizationHeader) return null;
  const match = /^Bearer\s+(.+)$/i.exec(authorizationHeader.trim());
  const candidate = match?.[1]?.trim() ?? "";
  if (candidate.length === 0) return null;

  const tokenMap = collectRelayTokens(env);
  if (tokenMap.size === 0) return null;

  const candidateDigest = await sha256Bytes(candidate);
  let matchedLabel: string | null = null;
  for (const [label, secret] of tokenMap) {
    const secretDigest = await sha256Bytes(secret);
    if (constantTimeEqual(candidateDigest, secretDigest) && matchedLabel === null) {
      matchedLabel = label;
    }
  }
  return matchedLabel;
}

export function isTopicAllowed(
  pushType: "alert" | "liveactivity",
  topic: string,
  allowedBundleIds: ReadonlyArray<string>,
): boolean {
  if (pushType === "alert") {
    return allowedBundleIds.includes(topic);
  }
  const suffix = ".push-type.liveactivity";
  if (!topic.endsWith(suffix)) return false;
  const baseBundleId = topic.slice(0, -suffix.length);
  return allowedBundleIds.includes(baseBundleId);
}

async function getSigningKey(privateKeyPem: string): Promise<CryptoKey> {
  const fingerprint = base64UrlEncode(await sha256Bytes(privateKeyPem));
  if (cachedSigningKey !== null && cachedSigningKey.fingerprint === fingerprint) {
    return cachedSigningKey.key;
  }
  const der = pemToDerBytes(privateKeyPem);
  const key = await crypto.subtle.importKey(
    "pkcs8",
    der,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
  cachedSigningKey = { fingerprint, key };
  return key;
}

export async function signApnsJwt(input: {
  readonly teamId: string;
  readonly keyId: string;
  readonly privateKeyPem: string;
  readonly nowMs?: number;
  readonly forceRefresh?: boolean;
}): Promise<string> {
  // oxlint-disable-next-line effecttsgo/global-date -- Standalone Cloudflare Worker has no Effect runtime.
  const nowMs = input.nowMs ?? Date.now();
  const keyFingerprint = base64UrlEncode(await sha256Bytes(input.privateKeyPem));
  const cacheKey = `${input.teamId}:${input.keyId}:${keyFingerprint}`;
  if (
    !input.forceRefresh &&
    cachedJwt !== null &&
    cachedJwt.cacheKey === cacheKey &&
    nowMs - cachedJwt.issuedAtMs < JWT_CACHE_TTL_MS
  ) {
    return cachedJwt.token;
  }

  const header = base64UrlEncodeJson({ alg: "ES256", kid: input.keyId });
  const payload = base64UrlEncodeJson({
    iss: input.teamId,
    iat: Math.floor(nowMs / 1_000),
  });
  const signingInput = `${header}.${payload}`;
  const key = await getSigningKey(input.privateKeyPem);
  const signatureBuffer = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    key,
    textEncoder.encode(signingInput),
  );
  const token = `${signingInput}.${base64UrlEncode(new Uint8Array(signatureBuffer))}`;
  cachedJwt = { cacheKey, token, issuedAtMs: nowMs };
  return token;
}

export function resetPushRelayCachesForTest(): void {
  cachedSigningKey = null;
  cachedJwt = null;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

function apnsReasonFromBody(rawBody: string): string | undefined {
  const trimmed = rawBody.trim();
  if (trimmed.length === 0) return undefined;
  try {
    const parsed = JSON.parse(trimmed) as { readonly reason?: unknown };
    return typeof parsed.reason === "string" && parsed.reason.trim().length > 0
      ? parsed.reason.trim()
      : trimmed;
  } catch {
    return trimmed;
  }
}

function parseSendRequest(raw: unknown): ApnsRelaySendRequest | string {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return "Request body must be a JSON object.";
  }
  const record = raw as Record<string, unknown>;
  const token = typeof record.token === "string" ? record.token.trim() : "";
  if (!APNS_TOKEN_PATTERN.test(token)) {
    return "Invalid APNs device token.";
  }
  const environment = record.environment;
  if (environment !== "production" && environment !== "sandbox") {
    return "environment must be 'production' or 'sandbox'.";
  }
  const pushType = record.pushType;
  if (pushType !== "alert" && pushType !== "liveactivity") {
    return "pushType must be 'alert' or 'liveactivity'.";
  }
  const topic = typeof record.topic === "string" ? record.topic.trim() : "";
  if (topic.length === 0) {
    return "topic is required.";
  }
  const priority = record.priority;
  if (priority !== "5" && priority !== "10") {
    return "priority must be '5' or '10'.";
  }
  const payload = record.payload;
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    return "payload must be a JSON object.";
  }
  return {
    token,
    environment,
    pushType,
    topic,
    priority,
    payload: payload as Record<string, unknown>,
  };
}

function hasApnsCredentials(env: PushRelayEnv): env is PushRelayEnv & {
  readonly APNS_TEAM_ID: string;
  readonly APNS_KEY_ID: string;
  readonly APNS_PRIVATE_KEY: string;
} {
  return Boolean(
    env.APNS_TEAM_ID?.trim() && env.APNS_KEY_ID?.trim() && env.APNS_PRIVATE_KEY?.trim(),
  );
}

async function forwardToApns(input: {
  readonly env: PushRelayEnv & {
    readonly APNS_TEAM_ID: string;
    readonly APNS_KEY_ID: string;
    readonly APNS_PRIVATE_KEY: string;
  };
  readonly request: ApnsRelaySendRequest;
  readonly payloadJson: string;
  readonly forceRefreshJwt: boolean;
  readonly fetchImpl?: typeof fetch;
}): Promise<ApnsRelayDeliveryResult> {
  const jwt = await signApnsJwt({
    teamId: input.env.APNS_TEAM_ID.trim(),
    keyId: input.env.APNS_KEY_ID.trim(),
    privateKeyPem: input.env.APNS_PRIVATE_KEY,
    forceRefresh: input.forceRefreshJwt,
  });
  const authority =
    input.request.environment === "production"
      ? (input.env.APNS_PRODUCTION_AUTHORITY ?? APNS_PRODUCTION_AUTHORITY)
      : (input.env.APNS_SANDBOX_AUTHORITY ?? APNS_SANDBOX_AUTHORITY);
  const url = `${authority.replace(/\/+$/g, "")}/3/device/${encodeURIComponent(input.request.token)}`;
  const init: RequestInit = {
    method: "POST",
    headers: {
      authorization: `bearer ${jwt}`,
      "apns-push-type": input.request.pushType,
      "apns-topic": input.request.topic,
      "apns-priority": input.request.priority,
      "content-type": "application/json",
    },
    body: input.payloadJson,
  };
  // oxlint-disable-next-line effecttsgo/global-fetch -- Standalone Cloudflare Worker uses unbound global fetch to avoid workerd Illegal invocation.
  const response = await (input.fetchImpl ? input.fetchImpl(url, init) : fetch(url, init));
  const rawBody = await response.text();
  const reason = apnsReasonFromBody(rawBody);
  const apnsId = response.headers.get("apns-id");
  return {
    ok: response.status >= 200 && response.status < 300,
    status: response.status,
    ...(reason === undefined ? {} : { reason }),
    apnsId,
  };
}

function renderSetupHtml(origin: string): string {
  const escapedOrigin = origin
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="referrer" content="no-referrer" />
  <title>Wade Push Notifications Setup</title>
  <style>
    :root {
      color-scheme: light dark;
      --bg: #f6f6f7;
      --card: #ffffff;
      --border: rgba(15, 23, 42, 0.12);
      --fg: #111318;
      --muted: #5a6270;
      --accent: #111318;
      --accent-fg: #ffffff;
      --secondary: rgba(15, 23, 42, 0.06);
      --ok: #15803d;
      --err: #b91c1c;
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --bg: #0c0d10;
        --card: #15171c;
        --border: rgba(255, 255, 255, 0.12);
        --fg: #f3f4f6;
        --muted: #9ca3af;
        --accent: #f3f4f6;
        --accent-fg: #111318;
        --secondary: rgba(255, 255, 255, 0.08);
        --ok: #4ade80;
        --err: #f87171;
      }
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      display: grid;
      place-items: center;
      padding: 20px;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: var(--bg);
      color: var(--fg);
    }
    .card {
      width: 100%;
      max-width: 440px;
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 16px;
      padding: 24px;
      box-shadow: 0 12px 32px rgba(0, 0, 0, 0.08);
    }
    h1 {
      margin: 0 0 8px;
      font-size: 20px;
      line-height: 1.3;
    }
    p {
      margin: 0 0 16px;
      font-size: 14px;
      line-height: 1.5;
      color: var(--muted);
    }
    .actions {
      display: flex;
      flex-direction: column;
      gap: 10px;
      margin-bottom: 16px;
    }
    a.btn, button.btn {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 100%;
      padding: 12px 16px;
      border-radius: 10px;
      border: 1px solid transparent;
      font-size: 14px;
      font-weight: 600;
      text-decoration: none;
      cursor: pointer;
      font-family: inherit;
    }
    .primary {
      background: var(--accent);
      color: var(--accent-fg);
    }
    .secondary {
      background: var(--secondary);
      color: var(--fg);
      border-color: var(--border);
    }
    .status {
      font-size: 13px;
      margin-top: 8px;
      min-height: 18px;
    }
    .status.ok { color: var(--ok); }
    .status.err { color: var(--err); }
    code {
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 12px;
      word-break: break-all;
    }
    .meta {
      padding: 12px;
      border-radius: 10px;
      background: var(--secondary);
      font-size: 12px;
      color: var(--muted);
    }
    .hidden { display: none; }
  </style>
</head>
<body>
  <main class="card">
    <h1>Connect Wade Push Relay</h1>
    <p id="subtitle">Connect your Coordinator server to <code>${escapedOrigin}</code> for iOS notifications and Live Activities without storing Apple APNs keys on your machine.</p>
    <div id="missing" class="meta hidden">
      This link is missing its setup token. Ask the relay owner for a full setup link (<code>${escapedOrigin}/setup#token=…</code>).
    </div>
    <div id="ready" class="hidden">
      <div class="actions">
        <a id="open-desktop" class="btn primary" href="#">Open in Wade (Desktop)</a>
        <a id="open-ios" class="btn secondary" href="#">Open in Wade (iOS)</a>
        <button id="copy-link" class="btn secondary" type="button">Copy setup link</button>
      </div>
      <div class="meta">
        Or paste this setup link in <strong>Settings &rarr; Environments &rarr; Coordinator &rarr; Push relay</strong> on desktop, web, or iOS.
      </div>
      <div id="status" class="status" role="status"></div>
    </div>
  </main>
  <script>
    (function () {
      var hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ""));
      var queryParams = new URLSearchParams(window.location.search);
      var token = (hashParams.get("token") || queryParams.get("token") || "").trim();
      if (queryParams.has("token") && token) {
        window.history.replaceState(null, "", window.location.pathname + "#token=" + encodeURIComponent(token));
      }
      var readyEl = document.getElementById("ready");
      var missingEl = document.getElementById("missing");
      if (!token) {
        missingEl.classList.remove("hidden");
        return;
      }
      readyEl.classList.remove("hidden");
      var origin = window.location.origin;
      var setupUrl = origin + "/setup#token=" + encodeURIComponent(token);
      var deepQuery = "url=" + encodeURIComponent(origin) + "&token=" + encodeURIComponent(token);
      var desktopBtn = document.getElementById("open-desktop");
      var iosBtn = document.getElementById("open-ios");
      desktopBtn.href = "t3code://push-relay?" + deepQuery;
      iosBtn.href = "wade://push-relay?" + deepQuery;
      if (/iPhone|iPad|iPod/i.test(navigator.userAgent)) {
        iosBtn.className = "btn primary";
        desktopBtn.className = "btn secondary";
      }
      var statusEl = document.getElementById("status");
      document.getElementById("copy-link").addEventListener("click", function () {
        navigator.clipboard.writeText(setupUrl).then(function () {
          statusEl.className = "status ok";
          statusEl.textContent = "Setup link copied to clipboard.";
        }, function () {
          statusEl.className = "status err";
          statusEl.textContent = "Copy failed — copy the URL from your browser address bar.";
        });
      });
      fetch(origin + "/v1/auth/check", {
        headers: { Authorization: "Bearer " + token }
      }).then(function (res) {
        if (res.ok) {
          statusEl.className = "status ok";
          statusEl.textContent = "Link verified and ready.";
        } else {
          statusEl.className = "status err";
          statusEl.textContent = "This link's token is invalid or has been revoked.";
        }
      }).catch(function () {});
    })();
  </script>
</body>
</html>`;
}

export async function handlePushRelayRequest(
  request: Request,
  env: PushRelayEnv,
  fetchImpl?: typeof fetch,
): Promise<Response> {
  const url = new URL(request.url);

  if ((request.method === "GET" || request.method === "HEAD") && url.pathname === "/health") {
    return jsonResponse({ ok: true, apnsConfigured: hasApnsCredentials(env) });
  }

  if (
    (request.method === "GET" || request.method === "HEAD") &&
    (url.pathname === "/" || url.pathname === "/setup")
  ) {
    return new Response(request.method === "HEAD" ? null : renderSetupHtml(url.origin), {
      status: 200,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
        "referrer-policy": "no-referrer",
        "content-security-policy":
          "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'",
      },
    });
  }

  if (request.method === "GET" && url.pathname === "/v1/auth/check") {
    const client = await authenticateBearer(request.headers.get("authorization"), env);
    if (client === null) {
      return jsonResponse({ error: "Unauthorized" }, 401);
    }
    if (!hasApnsCredentials(env)) {
      return jsonResponse({ error: "Push relay APNs credentials are not configured." }, 503);
    }
    return jsonResponse({
      ok: true,
      client,
      allowedBundleIds: parseAllowedBundleIds(env.ALLOWED_BUNDLE_IDS),
    });
  }

  if (request.method === "POST" && url.pathname === "/v1/apns/send") {
    const client = await authenticateBearer(request.headers.get("authorization"), env);
    if (client === null) {
      return jsonResponse({ error: "Unauthorized" }, 401);
    }
    if (!hasApnsCredentials(env)) {
      return jsonResponse({ error: "Push relay APNs credentials are not configured." }, 503);
    }

    let rawJson: unknown;
    try {
      rawJson = await request.json();
    } catch {
      return jsonResponse({ error: "Invalid JSON body." }, 400);
    }

    const parsed = parseSendRequest(rawJson);
    if (typeof parsed === "string") {
      return jsonResponse({ error: parsed }, 400);
    }

    const allowedBundleIds = parseAllowedBundleIds(env.ALLOWED_BUNDLE_IDS);
    if (!isTopicAllowed(parsed.pushType, parsed.topic, allowedBundleIds)) {
      return jsonResponse({ error: `APNs topic '${parsed.topic}' is not allowed.` }, 403);
    }

    const payloadJson = JSON.stringify(parsed.payload);
    if (textEncoder.encode(payloadJson).byteLength > MAX_PAYLOAD_BYTES) {
      return jsonResponse({ error: "APNs payload exceeds maximum size." }, 413);
    }

    try {
      let result = await forwardToApns({
        env,
        request: parsed,
        payloadJson,
        forceRefreshJwt: false,
        ...(fetchImpl ? { fetchImpl } : {}),
      });
      if (result.status === 403 && result.reason === "ExpiredProviderToken") {
        cachedJwt = null;
        result = await forwardToApns({
          env,
          request: parsed,
          payloadJson,
          forceRefreshJwt: true,
          ...(fetchImpl ? { fetchImpl } : {}),
        });
      }
      return jsonResponse(result, 200);
    } catch (error) {
      return jsonResponse(
        {
          error: error instanceof Error ? error.message : "Upstream APNs request failed.",
        },
        502,
      );
    }
  }

  return jsonResponse({ error: "Not found" }, 404);
}

export default {
  fetch(request: Request, env: PushRelayEnv): Promise<Response> {
    return handlePushRelayRequest(request, env);
  },
};
