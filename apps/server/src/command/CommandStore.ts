import {
  CommandProjectHealth,
  CommandProjectMetric,
  CommandProjectThreadRef,
  type CommandProjectView,
  IsoDateTime,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

export class CommandStoreError extends Schema.TaggedError<CommandStoreError>()(
  "CommandStoreError",
  {
    operation: Schema.Literals([
      "get-state",
      "save-state",
      "list-projects",
      "upsert-project",
      "delete-project",
      "clear-projects",
    ]),
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Command store operation '${this.operation}' failed.`;
  }
}

export interface CommandPersistedState {
  readonly threadId: ThreadId | null;
  readonly projectId: ProjectId | null;
  readonly lastCheckedAt: IsoDateTime | null;
  readonly lastRefreshedAt: IsoDateTime | null;
  readonly lastFingerprint: string | null;
  readonly lastError: string | null;
}

const MetricsArraySchema = Schema.Array(CommandProjectMetric);
const ThreadsArraySchema = Schema.Array(CommandProjectThreadRef);
const StringArraySchema = Schema.Array(Schema.String);
const HeightsArraySchema = Schema.Array(Schema.Tuple([Schema.Int, Schema.Int]));

const decodeMetrics = Schema.decodeUnknownSync(Schema.fromJsonString(MetricsArraySchema));
const encodeMetrics = Schema.encodeSync(Schema.fromJsonString(MetricsArraySchema));
const decodeThreads = Schema.decodeUnknownSync(Schema.fromJsonString(ThreadsArraySchema));
const encodeThreads = Schema.encodeSync(Schema.fromJsonString(ThreadsArraySchema));
const decodeStrings = Schema.decodeUnknownSync(Schema.fromJsonString(StringArraySchema));
const encodeStrings = Schema.encodeSync(Schema.fromJsonString(StringArraySchema));
const decodeHeights = Schema.decodeUnknownSync(Schema.fromJsonString(HeightsArraySchema));
const encodeHeights = Schema.encodeSync(Schema.fromJsonString(HeightsArraySchema));
const isHealth = Schema.is(CommandProjectHealth);

const EMPTY_STATE: CommandPersistedState = {
  threadId: null,
  projectId: null,
  lastCheckedAt: null,
  lastRefreshedAt: null,
  lastFingerprint: null,
  lastError: null,
};

interface CommandStateRow {
  readonly thread_id: string | null;
  readonly project_id: string | null;
  readonly last_checked_at: string | null;
  readonly last_refreshed_at: string | null;
  readonly last_fingerprint: string | null;
  readonly last_error: string | null;
}

interface CommandProjectViewRow {
  readonly id: string;
  readonly title: string;
  readonly tagline: string;
  readonly health: string;
  readonly status_label: string;
  readonly accent_color: string | null;
  readonly summary: string;
  readonly metrics_json: string;
  readonly threads_json: string;
  readonly machine_labels_json: string;
  readonly html_attachment_id: string | null;
  readonly html_height: number | null;
  readonly html_heights_json: string | null;
  readonly artifact_count: number;
  readonly sort_order: number;
  readonly created_at: string;
  readonly updated_at: string;
}

function safeParse<A>(parse: (raw: string) => A, raw: string | null, fallback: A): A {
  if (raw === null) return fallback;
  try {
    return parse(raw);
  } catch {
    return fallback;
  }
}

function rowToProjectView(row: CommandProjectViewRow): CommandProjectView {
  const heights =
    row.html_heights_json === null
      ? undefined
      : safeParse(decodeHeights, row.html_heights_json, []);
  return {
    id: row.id,
    title: row.title,
    tagline: row.tagline,
    health: isHealth(row.health) ? row.health : "active",
    statusLabel: row.status_label,
    ...(row.accent_color ? { accentColor: row.accent_color } : {}),
    summary: row.summary,
    metrics: safeParse(decodeMetrics, row.metrics_json, []),
    threads: safeParse(decodeThreads, row.threads_json, []),
    machineLabels: safeParse(decodeStrings, row.machine_labels_json, []),
    htmlAttachmentId: row.html_attachment_id,
    ...(row.html_height === null ? {} : { htmlHeight: row.html_height }),
    ...(heights && heights.length > 0 ? { htmlHeights: heights } : {}),
    artifactCount: row.artifact_count,
    sortOrder: row.sort_order,
    createdAt: IsoDateTime.make(row.created_at),
    updatedAt: IsoDateTime.make(row.updated_at),
  };
}

export class CommandStore extends Context.Service<
  CommandStore,
  {
    readonly getState: Effect.Effect<CommandPersistedState, CommandStoreError>;
    readonly saveState: (state: CommandPersistedState) => Effect.Effect<void, CommandStoreError>;
    readonly listProjects: Effect.Effect<ReadonlyArray<CommandProjectView>, CommandStoreError>;
    readonly upsertProject: (view: CommandProjectView) => Effect.Effect<void, CommandStoreError>;
    readonly deleteProject: (id: string) => Effect.Effect<boolean, CommandStoreError>;
    readonly clearProjects: Effect.Effect<void, CommandStoreError>;
  }
>()("t3/command/CommandStore") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const getState = Effect.gen(function* () {
    const rows = yield* sql<CommandStateRow>`
      SELECT thread_id, project_id, last_checked_at, last_refreshed_at, last_fingerprint, last_error
      FROM command_state
      WHERE id = 1
    `.pipe(Effect.mapError((cause) => new CommandStoreError({ operation: "get-state", cause })));
    const row = rows[0];
    if (!row) return EMPTY_STATE;
    return {
      threadId: row.thread_id === null ? null : ThreadId.make(row.thread_id),
      projectId: row.project_id === null ? null : ProjectId.make(row.project_id),
      lastCheckedAt: row.last_checked_at === null ? null : IsoDateTime.make(row.last_checked_at),
      lastRefreshedAt:
        row.last_refreshed_at === null ? null : IsoDateTime.make(row.last_refreshed_at),
      lastFingerprint: row.last_fingerprint,
      lastError: row.last_error,
    };
  }).pipe(Effect.withSpan("CommandStore.getState"));

  const saveState = Effect.fn("CommandStore.saveState")(function* (state: CommandPersistedState) {
    yield* sql`
      INSERT INTO command_state (
        id, thread_id, project_id, last_checked_at, last_refreshed_at, last_fingerprint, last_error
      ) VALUES (
        1,
        ${state.threadId},
        ${state.projectId},
        ${state.lastCheckedAt},
        ${state.lastRefreshedAt},
        ${state.lastFingerprint},
        ${state.lastError}
      )
      ON CONFLICT(id) DO UPDATE SET
        thread_id = excluded.thread_id,
        project_id = excluded.project_id,
        last_checked_at = excluded.last_checked_at,
        last_refreshed_at = excluded.last_refreshed_at,
        last_fingerprint = excluded.last_fingerprint,
        last_error = excluded.last_error
    `.pipe(Effect.mapError((cause) => new CommandStoreError({ operation: "save-state", cause })));
  });

  const listProjects = Effect.gen(function* () {
    const rows = yield* sql<CommandProjectViewRow>`
      SELECT
        id, title, tagline, health, status_label, accent_color, summary,
        metrics_json, threads_json, machine_labels_json, html_attachment_id,
        html_height, html_heights_json, artifact_count, sort_order, created_at, updated_at
      FROM command_project_views
      ORDER BY sort_order ASC, updated_at DESC, id ASC
    `.pipe(
      Effect.mapError((cause) => new CommandStoreError({ operation: "list-projects", cause })),
    );
    return rows.map(rowToProjectView);
  }).pipe(Effect.withSpan("CommandStore.listProjects"));

  const upsertProject = Effect.fn("CommandStore.upsertProject")(function* (
    view: CommandProjectView,
  ) {
    const metricsJson = encodeMetrics(view.metrics);
    const threadsJson = encodeThreads(view.threads);
    const machineLabelsJson = encodeStrings(view.machineLabels);
    const htmlHeightsJson = view.htmlHeights === undefined ? null : encodeHeights(view.htmlHeights);
    yield* sql`
      INSERT INTO command_project_views (
        id, title, tagline, health, status_label, accent_color, summary,
        metrics_json, threads_json, machine_labels_json, html_attachment_id,
        html_height, html_heights_json, artifact_count, sort_order, created_at, updated_at
      ) VALUES (
        ${view.id},
        ${view.title},
        ${view.tagline},
        ${view.health},
        ${view.statusLabel},
        ${view.accentColor ?? null},
        ${view.summary},
        ${metricsJson},
        ${threadsJson},
        ${machineLabelsJson},
        ${view.htmlAttachmentId},
        ${view.htmlHeight ?? null},
        ${htmlHeightsJson},
        ${view.artifactCount},
        ${view.sortOrder},
        ${view.createdAt},
        ${view.updatedAt}
      )
      ON CONFLICT(id) DO UPDATE SET
        title = excluded.title,
        tagline = excluded.tagline,
        health = excluded.health,
        status_label = excluded.status_label,
        accent_color = excluded.accent_color,
        summary = excluded.summary,
        metrics_json = excluded.metrics_json,
        threads_json = excluded.threads_json,
        machine_labels_json = excluded.machine_labels_json,
        html_attachment_id = excluded.html_attachment_id,
        html_height = excluded.html_height,
        html_heights_json = excluded.html_heights_json,
        artifact_count = excluded.artifact_count,
        sort_order = excluded.sort_order,
        updated_at = excluded.updated_at
    `.pipe(
      Effect.mapError((cause) => new CommandStoreError({ operation: "upsert-project", cause })),
    );
  });

  const deleteProject = Effect.fn("CommandStore.deleteProject")(
    function* (id: string) {
      const existing = yield* sql<{ readonly id: string }>`
        SELECT id FROM command_project_views WHERE id = ${id}
      `;
      if (existing.length === 0) return false;
      yield* sql`
        DELETE FROM command_project_views WHERE id = ${id}
      `;
      return true;
    },
    Effect.mapError((cause) => new CommandStoreError({ operation: "delete-project", cause })),
  );

  const clearProjects = sql`DELETE FROM command_project_views`.pipe(
    Effect.asVoid,
    Effect.mapError((cause) => new CommandStoreError({ operation: "clear-projects", cause })),
    Effect.withSpan("CommandStore.clearProjects"),
  );

  return CommandStore.of({
    getState,
    saveState,
    listProjects,
    upsertProject,
    deleteProject,
    clearProjects,
  });
});

export const layer = Layer.effect(CommandStore, make);
