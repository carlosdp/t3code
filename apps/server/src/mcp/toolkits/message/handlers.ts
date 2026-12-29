import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import { isNetworkPath } from "@t3tools/shared/path";
import { shownAppUrl, shownFileKind, type ShownResult } from "@t3tools/shared/shownResult";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import {
  parseAttachmentFileExtension,
  parseThreadSegmentFromAttachmentId,
  toSafeThreadAttachmentSegment,
} from "../../../attachmentStore.ts";
import * as ServerConfig from "../../../config.ts";
import { threadWorkspaceRoot } from "../../../project/threadWorkspaceRoot.ts";
import { isWithinRoot } from "../../../workspace/KnownWorkspaces.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { loadCaller } from "../../threadAccess.ts";
import { MessageToolkit } from "./tools.ts";

const refuse = (code: OrchestratorMcpFailure["code"], message: string) =>
  Effect.fail(new OrchestratorMcpFailure({ code, message }));

// Existence of a file is itself an answer, so below full access only the thread's own folder is
// looked at, links included.
const shownPath = Effect.fn("MessageToolkit.shownPath")(function* (target: string) {
  const path = yield* Path.Path;
  const fileSystem = yield* FileSystem.FileSystem;
  if (shownFileKind(target) === null) {
    return yield* refuse(
      "invalid_request",
      "Only image, video, PDF, HTML and Markdown files can be shown. Link any other file in your reply.",
    );
  }
  const { caller, limits } = yield* loadCaller();
  const file = path.resolve(target);
  const root = caller === undefined ? undefined : yield* threadWorkspaceRoot(caller.id);
  const inWorkspace = root !== undefined && isWithinRoot(path, file, path.resolve(root));
  // Resolving a network path signs in to its host on Windows.
  if (!inWorkspace && (limits.runtimeMode !== "full-access" || isNetworkPath(target))) {
    return yield* refuse(
      "capability_denied",
      "Only full-access threads may show a file outside the thread's workspace. Link it in your reply.",
    );
  }
  const real = yield* fileSystem.realPath(file).pipe(Effect.orElseSucceed(() => null));
  const info =
    real === null ? null : yield* fileSystem.stat(real).pipe(Effect.orElseSucceed(() => null));
  const allowed =
    limits.runtimeMode === "full-access" ||
    (real !== null &&
      root !== undefined &&
      isWithinRoot(
        path,
        real,
        yield* fileSystem.realPath(root).pipe(Effect.orElseSucceed(() => root)),
      ));
  if (!allowed || info?.type !== "File") {
    return yield* refuse("invalid_request", `No file to show at ${target}.`);
  }
  return file;
});

const shownRender = Effect.fn("MessageToolkit.shownRender")(function* (attachmentId: string) {
  const scope = yield* McpInvocationContext.McpInvocationContext;
  const { thread } = yield* McpInvocationContext.requireThreadScope(scope, "show_result");
  const config = yield* ServerConfig.ServerConfig;
  const path = yield* Path.Path;
  const fileSystem = yield* FileSystem.FileSystem;
  const segment = parseThreadSegmentFromAttachmentId(attachmentId);
  const published =
    segment !== null &&
    segment === toSafeThreadAttachmentSegment(thread.threadId) &&
    parseAttachmentFileExtension(attachmentId) === "html" &&
    (yield* fileSystem
      .exists(path.join(config.attachmentsDir, `${attachmentId}.html`))
      .pipe(Effect.orElseSucceed(() => false)));
  if (!published) {
    return yield* refuse(
      "invalid_request",
      "Pass an absolute file path, a local http URL, or an attachmentId html_render returned in this thread.",
    );
  }
  return attachmentId;
});

const shownResult = Effect.fn("MessageToolkit.shownResult")(function* (input: {
  readonly target: string;
  readonly title: string;
}) {
  const path = yield* Path.Path;
  const title = input.title.trim() || "Result";
  const target = input.target.trim();
  if (path.isAbsolute(target)) {
    return { kind: "file", title, path: yield* shownPath(target) } satisfies ShownResult;
  }
  const url = shownAppUrl(target);
  if (url !== null) {
    const { limits } = yield* loadCaller();
    // Every device with this chat on screen requests the page without asking first.
    if (limits.runtimeMode !== "full-access") {
      return yield* refuse(
        "capability_denied",
        "Only full-access threads may show a running app. Link it in your reply.",
      );
    }
    return { kind: "app", title, url } satisfies ShownResult;
  }
  if (/^[a-z][a-z\d+.-]*:\/\//i.test(target)) {
    return yield* refuse(
      "invalid_request",
      "Only an app on this environment's localhost can be shown. Link any other address in your reply.",
    );
  }
  return {
    kind: "render",
    title,
    attachmentId: yield* shownRender(target),
  } satisfies ShownResult;
});

const handlers = {
  send_to_user: McpToolAccess.actsAsCaller((input) =>
    Effect.succeed({
      sentMessage: input.message,
      message: "Shown to the user. Don't repeat it.",
    }),
  ),
  show_result: McpToolAccess.actsAsCaller((input) =>
    shownResult(input).pipe(
      Effect.map((shown) => ({
        shownResult: shown,
        message: "Shown where there is room. Still link it in your reply.",
      })),
    ),
  ),
} satisfies McpToolAccess.Handlers<typeof MessageToolkit.tools>;

export const layer = McpToolAccess.toLayer(MessageToolkit, handlers);
