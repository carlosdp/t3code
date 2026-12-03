import { afterEach, expect, it, vi } from "vite-plus/test";

// Keep config parsing independent of local env files and build credentials.
vi.mock("../../scripts/lib/public-config.ts", () => ({
  loadRepoEnv: () => ({ APP_VARIANT: process.env.APP_VARIANT }),
}));

afterEach(() => {
  vi.unstubAllEnvs();
});

async function loadConfig(variant: string | undefined) {
  vi.resetModules();
  vi.stubEnv("APP_VARIANT", variant);
  return (await import("./app.config.ts")).default;
}

it.each(["prod", ""])("rejects APP_VARIANT=%j before selecting production IDs", async (value) => {
  await expect(loadConfig(value)).rejects.toThrow(
    "APP_VARIANT must be development, preview, or production.",
  );
});

it.each([
  [undefined, "xyz.carlosdp.wade", "Wade"],
  ["development", "xyz.carlosdp.wade.dev", "Wade Dev"],
  ["preview", "xyz.carlosdp.wade.preview", "Wade Preview"],
  ["production", "xyz.carlosdp.wade", "Wade"],
])(
  "keeps the Wade iOS and Android identifiers for APP_VARIANT=%j",
  async (value, identifier, appName) => {
    const config = await loadConfig(value);
    expect(config.name).toBe(appName);
    expect(config.slug).toBe("wade");
    expect(config.owner).toBe("carlosdp");
    expect(config.ios?.bundleIdentifier).toBe(identifier);
    expect(config.ios?.appleTeamId).toBe("R67KRJS7KF");
    expect(config.android?.package).toBe(identifier);
    expect(config.updates?.url).toBe("https://u.expo.dev/912016b0-d1c1-44dc-aa7b-1e25d6f2c5b0");
    expect(config.extra?.eas?.projectId).toBe("912016b0-d1c1-44dc-aa7b-1e25d6f2c5b0");
    expect(config.plugins).toContain("expo-background-task");
  },
);
