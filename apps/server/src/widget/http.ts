import { AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import { EnvironmentHttpApi } from "@t3tools/contracts/environmentHttp";
import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";

import {
  annotateEnvironmentRequest,
  failEnvironmentInternal,
  requireEnvironmentScope,
} from "../auth/http.ts";
import { traceLocalHandlerWork } from "../cloud/traceRelayRequest.ts";
import * as WidgetSnapshotService from "./WidgetSnapshotService.ts";

export const layer = HttpApiBuilder.group(
  EnvironmentHttpApi,
  "widget",
  Effect.fnUntraced(function* (handlers) {
    const widgetSnapshots = yield* WidgetSnapshotService.WidgetSnapshotService;

    return handlers.handle(
      "snapshot",
      Effect.fn("environment.widget.snapshot")(function* (args) {
        yield* annotateEnvironmentRequest(args.endpoint.name);
        yield* requireEnvironmentScope(AuthOrchestrationReadScope);
        return yield* widgetSnapshots
          .getSnapshot({ refreshLimits: args.query.refreshLimits === "1" })
          .pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failEnvironmentInternal("widget_snapshot_failed", cause)),
          );
      }),
    );
  }),
);
