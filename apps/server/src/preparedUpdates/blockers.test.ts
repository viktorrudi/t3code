import { expect, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { readBlockers } from "./PreparedUpdates.ts";

it.effect(
  "counts queued, preparing, waiting, subagents, completion work and pending effects, excluding passive background watches",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      for (const table of ["runs", "runtime_requests"])
        yield* sql.unsafe(`CREATE TABLE orchestration_v2_projection_${table} (status TEXT)`);
      yield* sql`CREATE TABLE orchestration_v2_projection_subagents (status TEXT, completion_delivery_state TEXT)`;
      yield* sql`CREATE TABLE orchestration_v2_projection_provider_threads (payload_json TEXT)`;
      yield* sql`CREATE TABLE orchestration_v2_effect_outbox (status TEXT)`;
      yield* sql`CREATE TABLE scheduled_tasks (last_run_status TEXT)`;
      yield* sql`CREATE TABLE scheduled_task_webhook_pending (state TEXT)`;
      expect(yield* readBlockers(sql)).toBe(0);
      yield* sql`INSERT INTO orchestration_v2_projection_runs (status) VALUES ('queued'), ('preparing'), ('waiting'), ('completed')`;
      yield* sql`INSERT INTO orchestration_v2_projection_subagents (status) VALUES ('pending'), ('running'), ('completed')`;
      yield* sql`INSERT INTO orchestration_v2_projection_runtime_requests (status) VALUES ('pending'), ('resolved')`;
      yield* sql`INSERT INTO orchestration_v2_effect_outbox (status) VALUES ('pending'), ('running'), ('succeeded')`;
      yield* sql`INSERT INTO orchestration_v2_projection_provider_threads (payload_json) VALUES (${'{"pendingBackgroundTasks":[{"kind":"command","awaited":false},{"kind":"monitor","awaited":false},{"kind":"command","awaited":true},{"kind":"subagent"},{"kind":"background_task"}]}'})`;
      expect(yield* readBlockers(sql)).toBe(11);
      yield* sql`INSERT INTO scheduled_tasks (last_run_status) VALUES ('running'), ('succeeded')`;
      yield* sql`INSERT INTO scheduled_task_webhook_pending (state) VALUES ('pending'), ('dispatching'), ('running'), ('completed'), ('failed')`;
      expect(yield* readBlockers(sql)).toBe(16);
      yield* sql`DELETE FROM scheduled_tasks`;
      yield* sql`DELETE FROM scheduled_task_webhook_pending`;
      yield* sql`DELETE FROM orchestration_v2_projection_runs`;
      yield* sql`DELETE FROM orchestration_v2_projection_subagents`;
      yield* sql`DELETE FROM orchestration_v2_projection_runtime_requests`;
      yield* sql`DELETE FROM orchestration_v2_effect_outbox`;
      yield* sql`UPDATE orchestration_v2_projection_provider_threads SET payload_json = ${'{"pendingBackgroundTasks":[{"kind":"command"},{"kind":"monitor"}]}'}`;
      expect(yield* readBlockers(sql)).toBe(0);
      yield* sql`INSERT INTO orchestration_v2_projection_subagents (status, completion_delivery_state)
        VALUES ('failed', 'pending'), ('failed', 'claimed'), ('failed', 'acknowledged'),
          ('completed', 'delivered'), ('failed', 'disposed'), ('idle', NULL)`;
      expect(yield* readBlockers(sql)).toBe(2);
      yield* sql`UPDATE orchestration_v2_projection_subagents
        SET completion_delivery_state = 'acknowledged'
        WHERE completion_delivery_state IN ('pending', 'claimed')`;
      expect(yield* readBlockers(sql)).toBe(0);
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);
