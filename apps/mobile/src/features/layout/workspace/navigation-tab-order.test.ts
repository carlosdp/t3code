import { expect, it, vi } from "vite-plus/test";
import { resolveSelectedNavigationTab, visibleNavigationTabs } from "./navigation-tab-order";
import { resolveWorkspaceTabOrder } from "./workspace-tabs-state";

vi.hoisted(() => vi.stubEnv("EXPO_OS", "ios"));
vi.unstubAllEnvs();

it("keeps the saved order and hidden tabs when a section is retired", () => {
  expect(visibleNavigationTabs(["usage", "retired", "threads"], ["retired", "usage"])).toEqual([
    "threads",
    "space",
    "issues",
  ]);
});

it("adds Space after Chats for existing iOS users without inheriting Command visibility", () => {
  const saved = ["threads", "command", "issues", "usage"];
  const order = resolveWorkspaceTabOrder(saved);
  expect(visibleNavigationTabs(order, ["command"])).toEqual([
    "threads",
    "space",
    "issues",
    "usage",
  ]);
  expect(visibleNavigationTabs(order, ["space"])).toEqual(["threads", "issues", "usage"]);
  expect(resolveSelectedNavigationTab(order, ["space"], "space")).toBe("threads");
});
