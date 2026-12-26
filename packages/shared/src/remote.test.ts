import { describe, expect, it } from "vite-plus/test";

import {
  buildPairingAppLink,
  buildPushRelayAppLink,
  parsePushRelaySetupLink,
  readPairingAppLink,
  readPushRelayAppLink,
  resolveRemotePairingTarget,
} from "./remote.ts";

describe("remote", () => {
  it("derives backend urls and token from a pairing url", () => {
    expect(
      resolveRemotePairingTarget({
        pairingUrl: "https://remote.example.com/pair#token=pairing-token",
      }),
    ).toEqual({
      credential: "pairing-token",
      httpBaseUrl: "https://remote.example.com/",
      wsBaseUrl: "wss://remote.example.com/",
    });
  });

  it("accepts pairing urls that still use a query token", () => {
    expect(
      resolveRemotePairingTarget({
        pairingUrl: "https://remote.example.com/pair?token=pairing-token",
      }),
    ).toEqual({
      credential: "pairing-token",
      httpBaseUrl: "https://remote.example.com/",
      wsBaseUrl: "wss://remote.example.com/",
    });
  });

  it("derives backend urls from hosted app pairing links", () => {
    expect(
      resolveRemotePairingTarget({
        pairingUrl:
          "https://app.t3.codes/pair?host=https%3A%2F%2Fdesktop.tailnet.ts.net%3A44342%2F#token=pairing-token",
      }),
    ).toEqual({
      credential: "pairing-token",
      httpBaseUrl: "https://desktop.tailnet.ts.net:44342/",
      wsBaseUrl: "wss://desktop.tailnet.ts.net:44342/",
    });
  });

  it("derives backend urls from a host and pairing code", () => {
    expect(
      resolveRemotePairingTarget({
        host: "https://remote.example.com",
        pairingCode: "pairing-token",
      }),
    ).toEqual({
      credential: "pairing-token",
      httpBaseUrl: "https://remote.example.com/",
      wsBaseUrl: "wss://remote.example.com/",
    });
  });

  it("preserves host ports when normalizing a bare host input", () => {
    expect(
      resolveRemotePairingTarget({
        host: "myserver.com:3000",
        pairingCode: "pairing-token",
      }),
    ).toEqual({
      credential: "pairing-token",
      httpBaseUrl: "https://myserver.com:3000/",
      wsBaseUrl: "wss://myserver.com:3000/",
    });
  });

  it("round-trips pairing urls through app links on every channel scheme", () => {
    const pairingUrl = "https://vps.example.com/pair#token=ABC123";
    const appLink = buildPairingAppLink(pairingUrl);
    expect(appLink.startsWith("t3code://pair?")).toBe(true);
    expect(readPairingAppLink(appLink)).toBe(pairingUrl);
    expect(readPairingAppLink(appLink.replace("t3code:", "t3code-dev:"))).toBe(pairingUrl);
    expect(readPairingAppLink("t3code://pair")).toBeNull();
    expect(readPairingAppLink(appLink.replace("//pair?", "//pair/other?"))).toBeNull();
    expect(
      readPairingAppLink(`t3code://threads?pairingUrl=${encodeURIComponent(pairingUrl)}`),
    ).toBeNull();
    expect(
      readPairingAppLink(`https://pair?pairingUrl=${encodeURIComponent(pairingUrl)}`),
    ).toBeNull();
  });

  it("parses push relay setup links and app deep links", () => {
    expect(parsePushRelaySetupLink("https://push.carlosdp.xyz/setup#token=secret-1")).toEqual({
      url: "https://push.carlosdp.xyz",
      token: "secret-1",
    });
    expect(parsePushRelaySetupLink("https://push.carlosdp.xyz/relay/setup?token=secret-2")).toEqual(
      {
        url: "https://push.carlosdp.xyz/relay",
        token: "secret-2",
      },
    );
    expect(parsePushRelaySetupLink("push.carlosdp.xyz/setup#token=secret-3")).toEqual({
      url: "https://push.carlosdp.xyz",
      token: "secret-3",
    });

    const appLink = buildPushRelayAppLink({
      url: "https://push.carlosdp.xyz",
      token: "secret-4",
    });
    expect(appLink.startsWith("t3code://push-relay?")).toBe(true);
    expect(readPushRelayAppLink(appLink)).toEqual({
      url: "https://push.carlosdp.xyz",
      token: "secret-4",
    });
    expect(readPushRelayAppLink(appLink.replace("t3code:", "wade:"))).toEqual({
      url: "https://push.carlosdp.xyz",
      token: "secret-4",
    });
    expect(readPushRelayAppLink(appLink.replace("t3code:", "wade-dev:"))).toEqual({
      url: "https://push.carlosdp.xyz",
      token: "secret-4",
    });
    expect(parsePushRelaySetupLink(appLink)).toEqual({
      url: "https://push.carlosdp.xyz",
      token: "secret-4",
    });

    expect(parsePushRelaySetupLink("https://push.carlosdp.xyz/setup")).toBeNull();
    expect(
      readPushRelayAppLink("t3code://push-relay?url=javascript:alert(1)&token=abc"),
    ).toBeNull();
    expect(parsePushRelaySetupLink("javascript:alert(1)#token=abc")).toBeNull();
  });
});
