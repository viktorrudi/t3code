import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE shared_thread_groups (
    id INTEGER PRIMARY KEY CHECK (id = 1), revision INTEGER NOT NULL, groups_json TEXT NOT NULL
  )`;
  yield* sql`INSERT INTO shared_thread_groups VALUES (1, 0, '[]')`;
  yield* sql`CREATE TABLE shared_thread_group_imports (
    source_id TEXT PRIMARY KEY, conflicts_json TEXT NOT NULL, group_ids_json TEXT NOT NULL
  )`;
});
