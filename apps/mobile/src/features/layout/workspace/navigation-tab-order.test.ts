import { expect, it, vi } from "vite-plus/test";
import { resolveSelectedNavigationTab, visibleNavigationTabs } from "./navigation-tab-order";
import { resolveWorkspaceTabOrder } from "./workspace-tabs-state";

vi.hoisted(() => vi.stubEnv("EXPO_OS", "ios"));
vi.unstubAllEnvs();

it("keeps the saved order and hidden tabs when a section is retired", () => {
  expect(visibleNavigationTabs(["usage", "retired", "threads"], ["retired", "usage"])).toEqual([
    "threads",
    "issues",
  ]);
});

it("migrates the retired map tab to Chats even when it was not first", () => {
  const order = resolveWorkspaceTabOrder(["usage", "space", "threads", "issues"]);
  expect(visibleNavigationTabs(order, ["space"])).toEqual(["threads", "issues", "usage"]);
  expect(resolveSelectedNavigationTab(["usage", "threads", "issues"], ["space"], "space")).toBe(
    "threads",
  );
  expect(resolveSelectedNavigationTab(order, ["threads"], "space")).toBe("issues");
});
