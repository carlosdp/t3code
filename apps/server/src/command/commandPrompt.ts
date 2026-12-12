export interface CommandSweepPromptInput {
  readonly isInitialSweep: boolean;
  readonly reason: "scheduled" | "manual";
  readonly customInstructions: string;
  readonly activeThreadCount: number;
  readonly connectedMachineCount: number;
  readonly existingProjectIds: ReadonlyArray<string>;
}

const VISUAL_ONE_PAGER_DESIGN_GUIDE = `
Visual One-Pager Design Standards (HTML passed to t3_command_upsert_project):
- Design each project view as a crisp, editorial, visual-first executive one-pager that communicates the project's true status in 10 seconds.
- Self-contained HTML5 document (<!doctype html><html>...) with inline <style> and inline SVG graphics. Never load external scripts or CDNs; everything must render offline and over Tailscale.
- NEVER use viewport height units (vh, svh, lvh, dvh, vb, vmax). Let natural content height flow cleanly.
- Use Wade's live theme CSS custom properties so the page automatically looks native in both dark and light modes:
  --background, --foreground, --card, --card-foreground, --muted, --muted-foreground, --border, --accent, --chart-1, --chart-2, --chart-3, --chart-4, --chart-5, --chart-6, --radius, --font-sans, --font-mono.
  Set body { margin: 0; background: transparent; color: var(--foreground); font-family: var(--font-sans); }.
- Structure each one-pager visually with varied, high-signal modules tailored to what the project is actually doing:
  1. Executive Brief Banner: Plain-language 2-3 sentence status explainer ("Where things stand right now" & "What matters next"), with zero raw log dumps or jargon soup.
  2. KPI / Telemetry Strip: 3-4 clean metric tiles with real numbers, trend indicators, or mini SVG sparklines derived from the monitored threads (e.g. active streams, turns/progress, machines involved, blockers/approvals waiting).
  3. Data Visualizations & Diagrams (inline SVG): Include at least 1-2 genuinely informative bespoke visuals (such as workstream progress bars or milestone timeline, activity distribution across threads/machines, ring/donut breakdown of task phases, architecture/pipeline diagram, or trend chart).
  4. Active Workstreams / Threads Matrix: Clean scannable cards showing each active thread across machines, what it is concretely accomplishing, its live state (running, waiting for approval/input, wrapping up), and any decision needed from the user.
  5. Recent Visual Artifacts (when threads have screenshots, images, or HTML renders): Embed local image artifacts using their absolute file path (<img src="/abs/path/..." />). Wade automatically inlines them and wires click-to-zoom lightbox. If no image files exist, summarize key visual deliverables or milestones cleanly.
- Keep spacing generous, typography crisp (tabular-nums for metrics), cards subtle (1px solid var(--border), background: var(--card)), and layout responsive from 360px mobile to 1200px desktop.
`.trim();

export function buildCommandSweepPrompt(input: CommandSweepPromptInput): string {
  const customBlock =
    input.customInstructions.trim().length > 0
      ? `\n\nUser-configured Command preferences:\n${input.customInstructions.trim()}`
      : "";

  if (input.isInitialSweep) {
    return [
      "You are Wade Command, the persistent mission-control intelligence monitoring all active threads across all connected machines.",
      "",
      "Your responsibility:",
      "1. Call `t3_command_snapshot` to inspect every active (unsettled, non-archived) thread across the local machine, Coordinator member machines, linked environments, and client-observed machines, along with any existing Command project views.",
      "2. Figure out the cleanest logical delimitation of active projects based on what the threads are actually working on (group tightly related threads across repos or machines into one cohesive project view; split unrelated initiatives into separate project views when helpful).",
      "3. When a thread looks important or changed since your last sweep, call `t3_thread_read` (passing `environmentId` for linked remote machines) to understand the concrete progress, decisions, stats, and recent visual artifacts.",
      "4. For each active logical project, call `t3_command_upsert_project` with structured summary metadata AND a richly designed, visual-first HTML one-pager.",
      "5. For any existing project view whose underlying threads have all settled or completed, call `t3_command_remove_project` so Command stays crisp and focused strictly on active work.",
      "",
      VISUAL_ONE_PAGER_DESIGN_GUIDE,
      customBlock,
      "",
      `Current trigger: ${input.reason} sweep (${input.activeThreadCount} active threads across ${input.connectedMachineCount} machines; existing views: ${input.existingProjectIds.length > 0 ? input.existingProjectIds.join(", ") : "none"}).`,
      "Run this sweep now, update the project views using the Command tools, and conclude with a brief 2-4 line summary of what changed.",
    ]
      .filter((line) => line !== undefined)
      .join("\n");
  }

  return [
    `[Wade Command ${input.reason} sweep]`,
    `Active snapshot hint: ${input.activeThreadCount} active threads across ${input.connectedMachineCount} machines. Current published views: ${input.existingProjectIds.length > 0 ? input.existingProjectIds.join(", ") : "none"}.`,
    "Call `t3_command_snapshot` to see what changed across all machines since your previous sweep.",
    "- Update (`t3_command_upsert_project`) any project view whose threads progressed, changed status, produced new visual artifacts, or gained/lost active streams.",
    "- Create (`t3_command_upsert_project`) views for any newly introduced active projects.",
    "- Remove (`t3_command_remove_project`) any project view whose threads have all settled or disappeared from active threads.",
    "- Leave unchanged project views untouched to avoid churn.",
    customBlock,
    "Finish with a concise summary of what changed.",
  ]
    .filter((line) => line.length > 0)
    .join("\n");
}
