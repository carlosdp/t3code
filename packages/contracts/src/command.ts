import * as Schema from "effect/Schema";
import { IsoDateTime, ProjectId, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { ModelSelection } from "./modelSelection.ts";

const COMMAND_REFRESH_INTERVAL_MIN_MINUTES = 1;
const COMMAND_REFRESH_INTERVAL_MAX_MINUTES = 1440;
export const DEFAULT_COMMAND_REFRESH_INTERVAL_MINUTES = 10;

export const CommandRefreshIntervalMinutes = Schema.Int.check(
  Schema.isBetween({
    minimum: COMMAND_REFRESH_INTERVAL_MIN_MINUTES,
    maximum: COMMAND_REFRESH_INTERVAL_MAX_MINUTES,
  }),
);
export type CommandRefreshIntervalMinutes = typeof CommandRefreshIntervalMinutes.Type;

export const CommandProjectHealth = Schema.Literals([
  "on_track",
  "active",
  "needs_attention",
  "blocked",
  "wrapping_up",
]);
export type CommandProjectHealth = typeof CommandProjectHealth.Type;

export const CommandProjectMetricTone = Schema.Literals([
  "neutral",
  "positive",
  "warning",
  "danger",
]);
export type CommandProjectMetricTone = typeof CommandProjectMetricTone.Type;

export const CommandProjectMetric = Schema.Struct({
  label: TrimmedNonEmptyString,
  value: TrimmedNonEmptyString,
  delta: Schema.optional(Schema.String),
  tone: Schema.optional(CommandProjectMetricTone),
});
export type CommandProjectMetric = typeof CommandProjectMetric.Type;

export const CommandProjectThreadRef = Schema.Struct({
  environmentId: TrimmedNonEmptyString,
  environmentLabel: TrimmedNonEmptyString,
  threadId: TrimmedNonEmptyString,
  threadTitle: TrimmedNonEmptyString,
  projectTitle: Schema.optional(Schema.String),
  phase: TrimmedNonEmptyString,
  summary: Schema.optional(Schema.String),
});
export type CommandProjectThreadRef = typeof CommandProjectThreadRef.Type;

export const CommandProjectView = Schema.Struct({
  id: TrimmedNonEmptyString,
  title: TrimmedNonEmptyString,
  tagline: Schema.String,
  health: CommandProjectHealth,
  statusLabel: Schema.String,
  accentColor: Schema.optional(Schema.String),
  summary: Schema.String,
  metrics: Schema.Array(CommandProjectMetric),
  threads: Schema.Array(CommandProjectThreadRef),
  machineLabels: Schema.Array(TrimmedNonEmptyString),
  htmlAttachmentId: Schema.NullOr(Schema.String),
  htmlHeight: Schema.optional(Schema.Int),
  htmlHeights: Schema.optional(Schema.Array(Schema.Tuple([Schema.Int, Schema.Int]))),
  artifactCount: Schema.Int,
  sortOrder: Schema.Int,
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type CommandProjectView = typeof CommandProjectView.Type;

export const CommandMonitorStatus = Schema.Literals(["idle", "refreshing", "error"]);
export type CommandMonitorStatus = typeof CommandMonitorStatus.Type;

export const CommandObservedThread = Schema.Struct({
  environmentId: TrimmedNonEmptyString,
  environmentLabel: TrimmedNonEmptyString,
  threadId: TrimmedNonEmptyString,
  threadTitle: TrimmedNonEmptyString,
  projectTitle: Schema.optional(Schema.String),
  branch: Schema.optional(Schema.String),
  phase: TrimmedNonEmptyString,
  headline: Schema.optional(Schema.String),
  modelTitle: Schema.optional(Schema.String),
  updatedAt: IsoDateTime,
});
export type CommandObservedThread = typeof CommandObservedThread.Type;

export const CommandStateSnapshot = Schema.Struct({
  enabled: Schema.Boolean,
  modelSelection: Schema.NullOr(ModelSelection),
  refreshIntervalMinutes: CommandRefreshIntervalMinutes,
  instructions: Schema.String,
  threadId: Schema.NullOr(ThreadId),
  projectId: Schema.NullOr(ProjectId),
  status: CommandMonitorStatus,
  lastCheckedAt: Schema.NullOr(IsoDateTime),
  lastRefreshedAt: Schema.NullOr(IsoDateTime),
  nextRefreshAt: Schema.NullOr(IsoDateTime),
  lastError: Schema.NullOr(Schema.String),
  activeThreadCount: Schema.Int,
  connectedMachineCount: Schema.Int,
  projects: Schema.Array(CommandProjectView),
});
export type CommandStateSnapshot = typeof CommandStateSnapshot.Type;

export const CommandRefreshNowInput = Schema.Struct({
  force: Schema.optional(Schema.Boolean),
  observedThreads: Schema.optional(Schema.Array(CommandObservedThread)),
});
export type CommandRefreshNowInput = typeof CommandRefreshNowInput.Type;

export const CommandSyncObservedThreadsInput = Schema.Struct({
  threads: Schema.Array(CommandObservedThread),
});
export type CommandSyncObservedThreadsInput = typeof CommandSyncObservedThreadsInput.Type;

export const CommandDeleteProjectInput = Schema.Struct({
  projectViewId: TrimmedNonEmptyString,
});
export type CommandDeleteProjectInput = typeof CommandDeleteProjectInput.Type;

export const CommandEnsureThreadResult = Schema.Struct({
  threadId: ThreadId,
  projectId: ProjectId,
});
export type CommandEnsureThreadResult = typeof CommandEnsureThreadResult.Type;

export class CommandServiceError extends Schema.TaggedError<CommandServiceError>()(
  "CommandServiceError",
  {
    operation: Schema.Literals([
      "get-state",
      "subscribe",
      "refresh",
      "ensure-thread",
      "reset-thread",
      "upsert-project",
      "delete-project",
      "sync-observed",
    ]),
    reason: Schema.optional(Schema.String),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return this.reason ?? `Command operation '${this.operation}' failed.`;
  }
}
