import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    CREATE TABLE IF NOT EXISTS command_state (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      thread_id TEXT,
      project_id TEXT,
      last_checked_at TEXT,
      last_refreshed_at TEXT,
      last_fingerprint TEXT,
      last_error TEXT
    )
  `;

  yield* sql`
    CREATE TABLE IF NOT EXISTS command_project_views (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      tagline TEXT NOT NULL,
      health TEXT NOT NULL,
      status_label TEXT NOT NULL,
      accent_color TEXT,
      summary TEXT NOT NULL,
      metrics_json TEXT NOT NULL,
      threads_json TEXT NOT NULL,
      machine_labels_json TEXT NOT NULL,
      html_attachment_id TEXT,
      html_height INTEGER,
      html_heights_json TEXT,
      artifact_count INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `;
});
