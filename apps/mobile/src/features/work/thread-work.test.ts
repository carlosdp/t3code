import { expect, it } from "vite-plus/test";

import { deriveThreadWork } from "./thread-work";

type Projection = Parameters<typeof deriveThreadWork>[0];

const tool = (runId: string, toolName: string, data: object, status = "completed") => ({
  type: "dynamic_tool",
  id: `${runId}-${toolName}`,
  runId,
  status,
  toolName: `mcp__t3-code__${toolName}`,
  output: { content: [], structuredContent: data },
});
const show = (runId: string, shownResult: object, status?: string) =>
  tool(runId, "show_result", { shownResult }, status);
const page = (runId: string) =>
  tool(runId, "html_render", {
    htmlRender: { attachmentId: `${runId}-html`, title: "Chart", height: 320 },
  });
const picture = (runId: string) => ({
  type: "assistant_message",
  id: `${runId}-message`,
  runId,
  streaming: false,
  text: "![Before](/work/before.png)",
});
const plan = (runId: string) => ({
  type: "todo_list",
  id: `${runId}-plan`,
  runId,
  steps: [{ id: "1", text: "Measure", status: "completed" }],
});
const edit = (runId: string) => ({
  type: "file_change",
  id: `${runId}-edit`,
  runId,
  status: "completed",
  fileName: "/work/src/app.ts",
});
const report = { kind: "file", title: "Report", path: "/work/report.pdf" };

function work(...items: ReadonlyArray<{ readonly runId: string }>) {
  const runs = [...new Set(items.map((item) => item.runId))];
  return deriveThreadWork({
    runs: runs.map((id) => ({ id, status: "completed" })),
    visibleTurnItems: items.map((item) => ({ item })),
  } as unknown as Projection);
}

it("puts the agent's newest choice on the page, and the newest page or picture without one", () => {
  expect(work(edit("a"))).toBeNull();
  expect(work(page("a"), picture("b"))?.result).toMatchObject({ kind: "media" });
  expect(work(page("a"), show("a", report), picture("b"))?.result).toMatchObject(report);
  expect(work(show("a", report), page("a"))?.result).toMatchObject(report);
  // A page published in a later run was put up on purpose too.
  expect(work(show("a", report), page("b"))?.result).toMatchObject({ kind: "render" });
  // A refused choice names nothing to show.
  expect(work(picture("a"), show("a", report, "failed"))?.result).toMatchObject({ kind: "media" });
  // A chosen page keeps the height its own call measured.
  const chosen = { kind: "render", title: "Chart", attachmentId: "a-html" };
  expect(work(page("a"), page("b"), show("b", chosen))?.result).toMatchObject({
    render: { attachmentId: "a-html", height: 320 },
  });
});

it("opens on what the newest run brought and keeps the rest a tab away", () => {
  expect(work(show("a", report), plan("b"))).toMatchObject({
    kinds: ["result", "plan"],
    best: "plan",
  });
  expect(work(plan("a"), show("a", report))?.best).toBe("result");
  // The same file shown again is new to look at.
  expect(work(show("a", report))?.arrival).not.toBe(
    work(show("a", report), show("b", report))?.arrival,
  );
});
