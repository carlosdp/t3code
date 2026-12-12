import { OrchestratorMcpFailure } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import * as CommandService from "../../../command/CommandService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { CommandToolkit } from "./tools.ts";

const toFailure = (error: { readonly message: string }) =>
  new OrchestratorMcpFailure({
    code: "orchestration_error",
    message: error.message,
  });

const handlers = {
  t3_command_snapshot: McpToolAccess.readsAsCaller(() =>
    Effect.gen(function* () {
      const command = yield* CommandService.CommandService;
      return yield* command.collectActivitySnapshot.pipe(Effect.mapError(toFailure));
    }),
  ),
  t3_command_upsert_project: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const command = yield* CommandService.CommandService;
      const project = yield* command
        .upsertProject({
          id: input.id,
          title: input.title,
          tagline: input.tagline,
          health: input.health,
          statusLabel: input.statusLabel,
          accentColor: input.accentColor,
          summary: input.summary,
          metrics: input.metrics,
          threads: input.threads,
          machineLabels: input.machineLabels,
          html: input.html,
          htmlPath: input.htmlPath,
          height: input.height,
          artifactCount: input.artifactCount,
          sortOrder: input.sortOrder,
          callerThreadId: scope.thread?.threadId,
        })
        .pipe(Effect.mapError(toFailure));
      return { project };
    }),
  ),
  t3_command_remove_project: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const command = yield* CommandService.CommandService;
      const state = yield* command.deleteProject(input.id).pipe(Effect.mapError(toFailure));
      return {
        removedId: input.id,
        remainingCount: state.projects.length,
      };
    }),
  ),
} satisfies McpToolAccess.Handlers<typeof CommandToolkit.tools>;

export const layer = McpToolAccess.toLayer(CommandToolkit, handlers);
