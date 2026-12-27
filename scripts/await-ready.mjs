#!/usr/bin/env node

// Wait for a TCP port to accept connections or a file to contain a pattern.
// Exits 0 on match, 1 on timeout, 2 on watched-process death, 3 on bad usage.
//
// Usage:
//   node scripts/await-ready.mjs port <port> [--host <host>] [--pid <pid>] [--timeout <seconds>]
//   node scripts/await-ready.mjs file <path> <pattern> [--pid <pid>] [--timeout <seconds>]

import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodePath from "node:path";
import * as NodeProcess from "node:process";

const args = NodeProcess.argv.slice(2);
const mode = args[0];

function flag(name) {
  const i = args.indexOf(name);
  if (i === -1 || i + 1 >= args.length) return undefined;
  return args[i + 1];
}

const pidStr = flag("--pid");
const watchPid = pidStr ? Number(pidStr) : undefined;
const timeoutSec = Number(flag("--timeout") ?? 120);
if (!(timeoutSec > 0) || (pidStr !== undefined && !(Number.isInteger(watchPid) && watchPid > 0))) {
  NodeProcess.stderr.write("--timeout and --pid need positive numbers\n");
  NodeProcess.exit(3);
}

if (!mode || (mode !== "port" && mode !== "file")) {
  NodeProcess.stderr.write(
    "Usage:\n  await-ready.mjs port <port> [--host h] [--pid p] [--timeout s]\n  await-ready.mjs file <path> <pattern> [--pid p] [--timeout s]\n",
  );
  NodeProcess.exit(3);
}

function pidAlive(pid) {
  try {
    NodeProcess.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function tcpProbe(host, port) {
  return new Promise((resolve) => {
    const socket = NodeNet.createConnection({ host, port });
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true;
      socket.removeAllListeners();
      socket.destroy();
      resolve(ok);
    };
    socket.once("connect", () => finish(true));
    socket.once("error", () => finish(false));
    socket.once("timeout", () => finish(false));
    socket.setTimeout(400);
  });
}

function fileContains(filePath, pattern) {
  try {
    const content = NodeFS.readFileSync(filePath, "utf8");
    return pattern instanceof RegExp ? pattern.test(content) : content.includes(pattern);
  } catch {
    return false;
  }
}

async function awaitPort() {
  const port = Number(args[1]);
  const host = flag("--host") ?? "127.0.0.1";
  if (!Number.isInteger(port) || port <= 0) {
    NodeProcess.stderr.write(`Bad port: ${args[1]}\n`);
    NodeProcess.exit(3);
  }

  const deadline = Date.now() + timeoutSec * 1000;
  const hosts = host === "127.0.0.1" ? ["127.0.0.1", "::1"] : [host];

  while (Date.now() < deadline) {
    if (watchPid !== undefined && !pidAlive(watchPid)) {
      NodeProcess.stderr.write(`Process ${watchPid} died before port ${port} was ready\n`);
      NodeProcess.exit(2);
    }
    for (const h of hosts) {
      if (await tcpProbe(h, port)) {
        NodeProcess.stdout.write(`${h}:${port}\n`);
        NodeProcess.exit(0);
      }
    }
    await new Promise((r) => setTimeout(r, 200));
  }

  NodeProcess.stderr.write(`Timed out after ${timeoutSec}s waiting for port ${port}\n`);
  NodeProcess.exit(1);
}

async function awaitFile() {
  const filePath = args[1];
  const pattern = args[2];
  if (!filePath || !pattern) {
    NodeProcess.stderr.write(
      "Usage: await-ready.mjs file <path> <pattern> [--pid p] [--timeout s]\n",
    );
    NodeProcess.exit(3);
  }

  const deadline = Date.now() + timeoutSec * 1000;

  // Check immediately in case the marker is already present.
  if (fileContains(filePath, pattern)) {
    NodeProcess.exit(0);
  }

  // Try fs.watch for near-instant notification; fall back to polling.
  let watcher;
  let matched = false;
  try {
    const dir = NodePath.dirname(filePath);
    const base = NodePath.basename(filePath);
    watcher = NodeFS.watch(dir, (eventType, filename) => {
      if (filename && filename !== base) return;
      if (fileContains(filePath, pattern)) {
        matched = true;
      }
    });
    watcher.on("error", () => {});
  } catch {
    // fs.watch unavailable on this filesystem; polling only.
  }

  const pidCheck = watchPid !== undefined ? 500 : undefined;
  const pollMs = watcher ? 1000 : 200;

  while (Date.now() < deadline) {
    if (matched || fileContains(filePath, pattern)) {
      watcher?.close();
      NodeProcess.exit(0);
    }
    if (watchPid !== undefined && !pidAlive(watchPid)) {
      watcher?.close();
      // It may have written the marker and exited since the check above.
      if (fileContains(filePath, pattern)) NodeProcess.exit(0);
      NodeProcess.stderr.write(
        `Process ${watchPid} died before "${pattern}" appeared in ${filePath}\n`,
      );
      NodeProcess.exit(2);
    }
    await new Promise((r) => setTimeout(r, pidCheck ?? pollMs));
  }

  watcher?.close();
  NodeProcess.stderr.write(
    `Timed out after ${timeoutSec}s waiting for "${pattern}" in ${filePath}\n`,
  );
  NodeProcess.exit(1);
}

if (mode === "port") {
  awaitPort();
} else {
  awaitFile();
}
