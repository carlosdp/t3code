import { describe, expect, it } from "vite-plus/test";

import { isLoopbackUrl, selectShareableCoordinatorUrl } from "./coordinatorHttp.ts";

describe("coordinatorHttp URL helpers", () => {
  it("identifies loopback and invalid URLs", () => {
    expect(isLoopbackUrl("http://localhost:3773")).toBe(true);
    expect(isLoopbackUrl("http://127.0.0.1:3773")).toBe(true);
    expect(isLoopbackUrl("http://127.0.0.5:3773")).toBe(true);
    expect(isLoopbackUrl("http://[::1]:3773")).toBe(true);
    expect(isLoopbackUrl("http://0.0.0.0:3773")).toBe(true);
    expect(isLoopbackUrl("not-a-url")).toBe(true);

    expect(isLoopbackUrl("https://mac-mini.tail1234.ts.net")).toBe(false);
    expect(isLoopbackUrl("http://100.64.1.10:3773")).toBe(false);
    expect(isLoopbackUrl("http://192.168.1.20:3773")).toBe(false);
  });

  it("prefers non-learned Tailscale routes and excludes loopback", () => {
    expect(
      selectShareableCoordinatorUrl([
        { httpBaseUrl: "http://127.0.0.1:3773" },
        { httpBaseUrl: "http://localhost:3773" },
      ]),
    ).toBeNull();

    expect(
      selectShareableCoordinatorUrl([
        { httpBaseUrl: "http://127.0.0.1:3773" },
        { httpBaseUrl: "http://192.168.1.20:3773/", network: "lan", learned: false },
        { httpBaseUrl: "https://mac-mini.tail1234.ts.net/", network: "tailscale", learned: false },
        { httpBaseUrl: "http://100.64.1.10:3773", network: "tailscale", learned: true },
      ]),
    ).toBe("https://mac-mini.tail1234.ts.net");

    expect(
      selectShareableCoordinatorUrl([
        { httpBaseUrl: "http://192.168.1.20:3773", network: "lan", learned: true },
        { httpBaseUrl: "http://100.64.1.10:3773/", network: "tailscale", learned: true },
      ]),
    ).toBe("http://100.64.1.10:3773");
  });
});
