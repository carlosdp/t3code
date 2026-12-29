import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import { HTML_RENDER_MAX_TITLE_LENGTH } from "@t3tools/shared/htmlRender";
import { SHOW_RESULT_MAX_TARGET_LENGTH, SHOW_RESULT_TOOL_NAME } from "@t3tools/shared/shownResult";
import { SEND_TO_USER_MAX_LENGTH, SEND_TO_USER_TOOL_NAME } from "@t3tools/shared/toolOutput";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";

import * as ServerConfig from "../../../config.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../../../project/ProjectService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

// Claude 5.1+ returns text written before a tool call only as a short summary; tool input arrives intact.
// It affects only the caller's thread, so read-only sandboxes and plan mode may use it.
const SendToUserTool = Tool.make(SEND_TO_USER_TOOL_NAME, {
  description:
    "Show the user a Markdown message in this thread, exactly as written, before your turn ends. Use it for content the user must read in full mid-turn, such as a draft, a code block, or what a question you are about to ask refers to. Don't repeat it in your reply.",
  parameters: Schema.Struct({
    message: Schema.String.check(
      Schema.isMinLength(1),
      Schema.isMaxLength(SEND_TO_USER_MAX_LENGTH),
    ).annotate({ description: "Markdown, shown verbatim." }),
  }),
  success: Schema.Struct({
    sentMessage: Schema.String,
    message: Schema.String,
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
  ],
})
  .annotate(Tool.Title, "Send a message to the user")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients)
  // Claude Code defers MCP tools behind ToolSearch; Anthropic says to declare this from the first request.
  .annotate(Tool.Meta, { "anthropic/alwaysLoad": true });

// Like html_render, it only adds to the caller's own thread. The clients open what it names.
const ShowResultTool = Tool.make(SHOW_RESULT_TOOL_NAME, {
  description:
    "Show one finished thing the user will want to look at (a document, picture, running app) beside this chat where the screen has room. The newest stays up. Still link it in your reply. Not for code, logs or progress.",
  parameters: Schema.Struct({
    target: Schema.String.check(
      Schema.isMinLength(1),
      Schema.isMaxLength(SHOW_RESULT_MAX_TARGET_LENGTH),
    ).annotate({
      description:
        "Absolute path to an image, video, PDF, HTML or Markdown file, a localhost URL, or an html_render attachmentId.",
    }),
    title: Schema.String.check(Schema.isMaxLength(HTML_RENDER_MAX_TITLE_LENGTH)),
  }),
  success: Schema.Struct({
    shownResult: Schema.Union([
      Schema.Struct({ kind: Schema.Literal("file"), title: Schema.String, path: Schema.String }),
      Schema.Struct({ kind: Schema.Literal("app"), title: Schema.String, url: Schema.String }),
      Schema.Struct({
        kind: Schema.Literal("render"),
        title: Schema.String,
        attachmentId: Schema.String,
      }),
    ]),
    message: Schema.String,
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    ProjectService.ProjectService,
    ServerConfig.ServerConfig,
    FileSystem.FileSystem,
    Path.Path,
  ],
})
  .annotate(Tool.Title, "Show a result")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const MessageToolkit = Toolkit.make(SendToUserTool, ShowResultTool);
