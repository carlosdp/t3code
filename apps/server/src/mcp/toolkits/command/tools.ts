import {
  CommandProjectHealth,
  CommandProjectMetric,
  CommandProjectThreadRef,
  CommandProjectView,
  OrchestratorMcpFailure,
} from "@t3tools/contracts";
import { HTML_RENDER_MAX_HEIGHT, HTML_RENDER_MIN_HEIGHT } from "@t3tools/shared/htmlRender";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as CommandService from "../../../command/CommandService.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const CommandSnapshotTool = Tool.make("t3_command_snapshot", {
  description:
    "Read all active (unsettled, non-archived) threads across local, Coordinator, linked, and observed machines, plus currently published Command project views.",
  success: Schema.Struct({
    capturedAt: Schema.String,
    localEnvironmentId: Schema.String,
    localEnvironmentLabel: Schema.String,
    machines: Schema.Array(
      Schema.Struct({
        environmentId: Schema.String,
        label: Schema.String,
        source: Schema.Literals(["local", "coordinator", "peer", "client"]),
        activeThreadCount: Schema.Int,
      }),
    ),
    activeThreads: Schema.Array(
      Schema.Struct({
        environmentId: Schema.String,
        environmentLabel: Schema.String,
        source: Schema.Literals(["local", "coordinator", "peer", "client"]),
        threadId: Schema.String,
        threadTitle: Schema.String,
        projectTitle: Schema.optional(Schema.String),
        branch: Schema.optional(Schema.String),
        phase: Schema.String,
        modelTitle: Schema.optional(Schema.String),
        snippet: Schema.optional(Schema.String),
        turnCount: Schema.optional(Schema.Int),
        recentArtifacts: Schema.optional(
          Schema.Array(
            Schema.Struct({
              kind: Schema.Literals(["html_render", "image_attachment"]),
              title: Schema.String,
              attachmentId: Schema.String,
            }),
          ),
        ),
        updatedAt: Schema.String,
      }),
    ),
    currentProjects: Schema.Array(
      Schema.Struct({
        id: Schema.String,
        title: Schema.String,
        health: CommandProjectHealth,
        statusLabel: Schema.String,
        updatedAt: Schema.String,
        threadKeys: Schema.Array(Schema.String),
      }),
    ),
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [McpInvocationContext.McpInvocationContext, CommandService.CommandService],
})
  .annotate(Tool.Title, "Read Command cross-machine snapshot")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const CommandUpsertProjectTool = Tool.make("t3_command_upsert_project", {
  description:
    "Create or update a Command project view with structured summary metadata and a visual-first self-contained HTML one-pager (inline SVG graphs, KPIs, plain-language status, recent visual artifacts; no vh units).",
  parameters: Schema.Struct({
    id: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(80)).annotate({
      description: "Stable lowercase slug identifying the logical project (e.g. 'ios-widgets').",
    }),
    title: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120)),
    tagline: Schema.String.check(Schema.isMaxLength(200)).annotate({
      description: "Concise one-line plain-language status headline.",
    }),
    health: CommandProjectHealth,
    statusLabel: Schema.String.check(Schema.isMaxLength(80)).annotate({
      description: "Short live badge text, e.g. '3 agents running · 1 waiting review'.",
    }),
    accentColor: Schema.optional(Schema.String.check(Schema.isMaxLength(32))),
    summary: Schema.String.check(Schema.isMaxLength(2000)).annotate({
      description: "Concise plain-language status explainer.",
    }),
    metrics: Schema.Array(CommandProjectMetric),
    threads: Schema.Array(CommandProjectThreadRef),
    machineLabels: Schema.optional(Schema.Array(Schema.String)),
    html: Schema.optional(
      Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(512_000)).annotate({
        description: "Self-contained HTML5 one-pager using Wade CSS theme vars; no vh units.",
      }),
    ),
    htmlPath: Schema.optional(Schema.String),
    height: Schema.optional(
      Schema.Int.check(
        Schema.isBetween({ minimum: HTML_RENDER_MIN_HEIGHT, maximum: HTML_RENDER_MAX_HEIGHT }),
      ),
    ),
    artifactCount: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
    sortOrder: Schema.optional(Schema.Int),
  }),
  success: Schema.Struct({
    project: CommandProjectView,
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    CommandService.CommandService,
  ],
})
  .annotate(Tool.Title, "Upsert Command project view")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const CommandRemoveProjectTool = Tool.make("t3_command_remove_project", {
  description:
    "Remove a Command project view when its active threads have all settled or finished.",
  parameters: Schema.Struct({
    id: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(80)),
  }),
  success: Schema.Struct({
    removedId: Schema.String,
    remainingCount: Schema.Int,
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    CommandService.CommandService,
  ],
})
  .annotate(Tool.Title, "Remove Command project view")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, true)
  .annotate(Tool.Idempotent, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const CommandToolkit = Toolkit.make(
  CommandSnapshotTool,
  CommandUpsertProjectTool,
  CommandRemoveProjectTool,
);
