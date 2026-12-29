import {
  AuthAccessWriteScope,
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
} from "@t3tools/contracts/auth";
import {
  EnvironmentHttpForbiddenError,
  EnvironmentHttpInternalServerError,
  EnvironmentHttpUnauthorizedError,
} from "@t3tools/contracts/environmentConnectHttp";
import { EnvironmentHttpApi } from "@t3tools/contracts/environmentHttp";
import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";

import {
  annotateEnvironmentRequest,
  failEnvironmentInternal,
  failEnvironmentInvalidRequest,
  requireEnvironmentScope,
} from "../auth/http.ts";
import { traceLocalHandlerWork } from "../cloud/traceRelayRequest.ts";
import * as SpaceSummaries from "./SpaceSummaries.ts";
import * as CoordinatorService from "./CoordinatorService.ts";

const mapMemberAuthAndInternalError = <A>(
  effect: Effect.Effect<
    A,
    CoordinatorService.CoordinatorMemberAuthError | CoordinatorService.CoordinatorOperationError
  >,
) =>
  effect.pipe(
    Effect.catchTags({
      CoordinatorMemberAuthError: (error) =>
        error.kind === "forbidden"
          ? Effect.fail(new EnvironmentHttpForbiddenError({ message: error.message }))
          : Effect.fail(new EnvironmentHttpUnauthorizedError({ message: error.message })),
      CoordinatorOperationError: (error) =>
        Effect.logError("coordinator member request failed", { cause: error }).pipe(
          Effect.andThen(
            Effect.fail(new EnvironmentHttpInternalServerError({ message: error.message })),
          ),
        ),
    }),
  );

export const layer = HttpApiBuilder.group(
  EnvironmentHttpApi,
  "coordinator",
  Effect.fnUntraced(function* (handlers) {
    const coordinator = yield* CoordinatorService.CoordinatorService;
    const space = yield* SpaceSummaries.SpaceSummaries;

    return handlers
      .handle(
        "state",
        Effect.fn("environment.coordinator.state")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationReadScope);
          return yield* coordinator.getState.pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failEnvironmentInternal("coordinator_state_failed", cause)),
          );
        }),
      )
      .handle(
        "setRole",
        Effect.fn("environment.coordinator.setRole")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthAccessWriteScope);
          return yield* coordinator.setRole(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failEnvironmentInternal("coordinator_config_failed", cause)),
          );
        }),
      )
      .handle(
        "setApnsRelay",
        Effect.fn("environment.coordinator.setApnsRelay")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthAccessWriteScope);
          return yield* coordinator.setApnsRelay(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catchTags({
              CoordinatorRequestError: () => failEnvironmentInvalidRequest("invalid_command"),
              CoordinatorOperationError: (cause) =>
                failEnvironmentInternal("coordinator_config_failed", cause),
            }),
          );
        }),
      )
      .handle(
        "clearApnsRelay",
        Effect.fn("environment.coordinator.clearApnsRelay")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthAccessWriteScope);
          return yield* coordinator.clearApnsRelay.pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failEnvironmentInternal("coordinator_config_failed", cause)),
          );
        }),
      )
      .handle(
        "inviteMember",
        Effect.fn("environment.coordinator.inviteMember")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthAccessWriteScope);
          return yield* coordinator.inviteMember(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catchTags({
              CoordinatorRequestError: () => failEnvironmentInvalidRequest("invalid_command"),
              CoordinatorOperationError: (cause) =>
                failEnvironmentInternal("coordinator_config_failed", cause),
            }),
          );
        }),
      )
      .handle(
        "revokeMember",
        Effect.fn("environment.coordinator.revokeMember")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthAccessWriteScope);
          return yield* coordinator.revokeMember(args.params.memberEnvironmentId).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failEnvironmentInternal("coordinator_config_failed", cause)),
          );
        }),
      )
      .handle(
        "setUpstream",
        Effect.fn("environment.coordinator.setUpstream")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthAccessWriteScope);
          return yield* coordinator.setUpstream(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catchTags({
              CoordinatorRequestError: () => failEnvironmentInvalidRequest("invalid_command"),
              CoordinatorOperationError: (cause) =>
                failEnvironmentInternal("coordinator_config_failed", cause),
            }),
          );
        }),
      )
      .handle(
        "clearUpstream",
        Effect.fn("environment.coordinator.clearUpstream")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthAccessWriteScope);
          return yield* coordinator.clearUpstream.pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failEnvironmentInternal("coordinator_config_failed", cause)),
          );
        }),
      )
      .handle(
        "registerDevice",
        Effect.fn("environment.coordinator.registerDevice")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationReadScope);
          return yield* coordinator.registerDevice(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failEnvironmentInternal("coordinator_device_failed", cause)),
          );
        }),
      )
      .handle(
        "unregisterDevice",
        Effect.fn("environment.coordinator.unregisterDevice")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationReadScope);
          return yield* coordinator.unregisterDevice(args.params.deviceId).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failEnvironmentInternal("coordinator_device_failed", cause)),
          );
        }),
      )
      .handle(
        "registerLiveActivity",
        Effect.fn("environment.coordinator.registerLiveActivity")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationReadScope);
          return yield* coordinator.registerLiveActivity(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failEnvironmentInternal("coordinator_device_failed", cause)),
          );
        }),
      )
      .handle(
        "widgetSnapshot",
        Effect.fn("environment.coordinator.widgetSnapshot")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationReadScope);
          return yield* coordinator
            .getWidgetSnapshot({ refreshLimits: args.query.refreshLimits === "1" })
            .pipe(
              traceLocalHandlerWork,
              Effect.catch((cause) => failEnvironmentInternal("coordinator_widget_failed", cause)),
            );
        }),
      )
      .handle(
        "spaceExcerpt",
        Effect.fn("environment.coordinator.spaceExcerpt")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationReadScope);
          yield* requireEnvironmentScope(AuthOrchestrationOperateScope);
          return yield* space.excerpt(args.payload);
        }),
      )
      .handle(
        "spaceSummary",
        Effect.fn("environment.coordinator.spaceSummary")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationReadScope);
          yield* requireEnvironmentScope(AuthOrchestrationOperateScope);
          return yield* space.summarize(args.payload);
        }),
      )
      .handle(
        "publishMemberActivity",
        Effect.fn("environment.coordinator.publishMemberActivity")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          return yield* coordinator.authenticateMemberBearer(args.headers.authorization).pipe(
            Effect.flatMap((memberEnvironmentId) =>
              coordinator.ingestMemberActivity(memberEnvironmentId, args.payload),
            ),
            mapMemberAuthAndInternalError,
          );
        }),
      )
      .handle(
        "syncMemberState",
        Effect.fn("environment.coordinator.syncMemberState")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          return yield* coordinator.authenticateMemberBearer(args.headers.authorization).pipe(
            Effect.flatMap((memberEnvironmentId) =>
              coordinator.syncMemberState(memberEnvironmentId, args.payload),
            ),
            mapMemberAuthAndInternalError,
          );
        }),
      )
      .handle(
        "publishMemberUsage",
        Effect.fn("environment.coordinator.publishMemberUsage")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          return yield* coordinator.authenticateMemberBearer(args.headers.authorization).pipe(
            Effect.flatMap((memberEnvironmentId) =>
              coordinator.ingestMemberUsage(memberEnvironmentId, args.payload),
            ),
            mapMemberAuthAndInternalError,
          );
        }),
      );
  }),
);
