#!/usr/bin/env node
// Manages per-client PUSH_RELAY_TOKEN_<LABEL> Cloudflare Worker secrets directly via API.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";

const DEFAULT_ACCOUNT_ID = "e5dda30de62b6634c4ffe5aeb85043bd";
const DEFAULT_SCRIPT_NAME = "wade-push-relay";
const DEFAULT_ORIGIN = "https://push.carlosdp.xyz";
const TOKEN_SECRET_PREFIX = "PUSH_RELAY_TOKEN_";

function parseFlags(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg.startsWith("--")) {
      const key = arg.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        flags[key] = next;
        i += 1;
      } else {
        flags[key] = "true";
      }
    } else {
      positional.push(arg);
    }
  }
  return { positional, flags };
}

function secretNameForLabel(rawLabel) {
  const label = rawLabel?.trim() ?? "";
  if (!/^[a-zA-Z0-9_]+$/.test(label)) {
    throw new Error(
      "Label must contain only letters, digits, or underscores (e.g. carlos, brother).",
    );
  }
  return `${TOKEN_SECRET_PREFIX}${label.toUpperCase()}`;
}

async function listWorkerSecrets({ apiToken, accountId, scriptName }) {
  const url = `https://api.cloudflare.com/client/v4/accounts/${accountId}/workers/scripts/${scriptName}/secrets`;
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${apiToken}` },
  });
  const payload = await response.json();
  if (!response.ok || payload?.success !== true) {
    throw new Error(
      `Failed to list Cloudflare secrets (HTTP ${response.status}): ${JSON.stringify(payload?.errors ?? payload)}`,
    );
  }
  return Array.isArray(payload.result) ? payload.result.map((entry) => entry.name) : [];
}

async function putWorkerSecret({ apiToken, accountId, scriptName, name, value }) {
  const url = `https://api.cloudflare.com/client/v4/accounts/${accountId}/workers/scripts/${scriptName}/secrets`;
  const response = await fetch(url, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${apiToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ name, text: value, type: "secret_text" }),
  });
  const payload = await response.json();
  if (!response.ok || payload?.success !== true) {
    throw new Error(
      `Failed to set Cloudflare secret ${name} (HTTP ${response.status}): ${JSON.stringify(payload?.errors ?? payload)}`,
    );
  }
}

async function deleteWorkerSecret({ apiToken, accountId, scriptName, name }) {
  const url = `https://api.cloudflare.com/client/v4/accounts/${accountId}/workers/scripts/${scriptName}/secrets/${encodeURIComponent(name)}`;
  const response = await fetch(url, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${apiToken}` },
  });
  const payload = await response.json();
  if (!response.ok || payload?.success !== true) {
    throw new Error(
      `Failed to delete Cloudflare secret ${name} (HTTP ${response.status}): ${JSON.stringify(payload?.errors ?? payload)}`,
    );
  }
}

async function main() {
  const { positional, flags } = parseFlags(process.argv.slice(2));
  const command = positional[0];
  const origin = (flags.origin ?? process.env.WADE_PUSH_RELAY_ORIGIN ?? DEFAULT_ORIGIN).replace(
    /\/+$/g,
    "",
  );
  const accountId = flags["account-id"] ?? process.env.CLOUDFLARE_ACCOUNT_ID ?? DEFAULT_ACCOUNT_ID;
  const scriptName = flags.script ?? DEFAULT_SCRIPT_NAME;
  const apiToken = process.env.CLOUDFLARE_API_TOKEN?.trim() ?? "";

  if (!apiToken) {
    throw new Error("CLOUDFLARE_API_TOKEN is required.");
  }

  if (command === "list") {
    const names = await listWorkerSecrets({ apiToken, accountId, scriptName });
    const clients = names
      .filter((name) => name.startsWith(TOKEN_SECRET_PREFIX))
      .map((name) => name.slice(TOKEN_SECRET_PREFIX.length).toLowerCase());
    if (clients.length === 0) {
      console.log(`No client tokens configured on ${scriptName}.`);
      return;
    }
    for (const client of clients) {
      console.log(client);
    }
    return;
  }

  if (command === "mint" || command === "add" || command === "rotate") {
    const secretName = secretNameForLabel(positional[1]);
    const token = `wpr_${NodeCrypto.randomBytes(24).toString("base64url")}`;
    await putWorkerSecret({ apiToken, accountId, scriptName, name: secretName, value: token });
    console.log(`Set ${secretName} on ${scriptName}.`);
    console.log(`Setup link: ${origin}/setup#token=${encodeURIComponent(token)}`);
    return;
  }

  if (command === "revoke") {
    const secretName = secretNameForLabel(positional[1]);
    await deleteWorkerSecret({ apiToken, accountId, scriptName, name: secretName });
    console.log(`Revoked ${secretName} on ${scriptName}.`);
    return;
  }

  if (command === "put-secret") {
    const name = positional[1]?.trim();
    const value =
      typeof flags.file === "string" ? NodeFS.readFileSync(flags.file, "utf8") : positional[2];
    if (!name || !value) {
      throw new Error("Usage: manage-token.mjs put-secret <name> <value> | --file <path>");
    }
    await putWorkerSecret({ apiToken, accountId, scriptName, name, value });
    console.log(`Set secret ${name} on ${scriptName}.`);
    return;
  }

  console.error(
    "Usage:\n  manage-token.mjs mint <label>\n  manage-token.mjs revoke <label>\n  manage-token.mjs list\n  manage-token.mjs put-secret <name> <value|--file path>",
  );
  process.exit(1);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
