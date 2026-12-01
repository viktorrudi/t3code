import { assert, describe, it } from "@effect/vitest";
import {
  EnvironmentId,
  ThreadId,
  SharedThreadGroupsError,
  type SharedThreadGroup,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ServerSettings from "../serverSettings.ts";
import migration from "../persistence/Migrations/104_SharedThreadGroups.ts";
import * as Groups from "./SharedThreadGroups.ts";

const authorityId = EnvironmentId.make("authority");
const group = (id: string, threadId: string): SharedThreadGroup => ({
  id,
  title: id,
  titleEdited: true,
  members: [{ environmentId: authorityId, threadId: ThreadId.make(threadId) }],
});
const dependencies = Layer.mergeAll(
  NodeSqliteClient.layer({ filename: ":memory:" }),
  ServerSettings.layerTest({ threadGroupsAuthorityEnvironmentId: authorityId }),
  Layer.succeed(ServerEnvironment.ServerEnvironmentIdentity, {
    getEnvironmentId: Effect.succeed(authorityId),
  }),
);
const snapshot = (service: Groups.SharedThreadGroups["Service"]) =>
  service.changes.pipe(
    Stream.runHead,
    Effect.map((value) => {
      assert(value._tag === "Some");
      return value.value;
    }),
  );

describe("shared thread groups", () => {
  it.effect(
    "persists atomic member moves and rejects stale revisions and duplicate membership",
    () =>
      Effect.gen(function* () {
        yield* migration;
        yield* Effect.gen(function* () {
          const service = yield* Groups.SharedThreadGroups;
          const first = yield* service.edit({
            expectedRevision: 0,
            edits: [
              { type: "put", group: group("one", "thread") },
              { type: "put", group: group("two", "other") },
            ],
          });
          assert.strictEqual(first.revision, 1);
          const stale = yield* service
            .edit({ expectedRevision: 0, edits: [{ type: "delete", id: "one" }] })
            .pipe(Effect.flip);
          assert.strictEqual(stale.reason, "conflict");
          const invalid = yield* service
            .edit({ expectedRevision: 1, edits: [{ type: "put", group: group("two", "thread") }] })
            .pipe(Effect.flip);
          assert.strictEqual(invalid.reason, "invalid");
          const moved = yield* service.edit({
            expectedRevision: 1,
            edits: [
              { type: "delete", id: "one" },
              {
                type: "put",
                group: {
                  ...group("two", "thread"),
                  members: [...group("two", "thread").members, ...group("two", "other").members],
                },
              },
            ],
          });
          assert.deepStrictEqual((yield* snapshot(service)).groups, moved.groups);
          const concurrent = yield* Effect.forEach(
            ["left", "right"],
            (title) =>
              service
                .edit({
                  expectedRevision: moved.revision,
                  edits: [{ type: "put", group: { ...moved.groups[0]!, title } }],
                })
                .pipe(Effect.isSuccess),
            { concurrency: 2 },
          );
          assert.strictEqual(concurrent.filter(Boolean).length, 1);
        }).pipe(Effect.provide(Groups.layer));
        yield* Effect.gen(function* () {
          const service = yield* Groups.SharedThreadGroups;
          assert.strictEqual((yield* snapshot(service)).groups[0]?.members.length, 2);
        }).pipe(Effect.provide(Layer.fresh(Groups.layer)));
      }).pipe(Effect.provide(dependencies)),
  );

  it.effect("imports once, preserves occupied members, and cannot resurrect deleted groups", () =>
    Effect.gen(function* () {
      yield* migration;
      yield* Effect.gen(function* () {
        const service = yield* Groups.SharedThreadGroups;
        yield* service.edit({
          expectedRevision: 0,
          edits: [{ type: "put", group: group("canonical", "occupied") }],
        });
        const input = {
          sourceId: "device-backup",
          groups: [
            group("same-members", "occupied"),
            {
              ...group("local", "free"),
              members: [...group("local", "free").members, ...group("local", "occupied").members],
            },
          ],
        };
        const imported = yield* service.importGroups(input);
        assert.deepStrictEqual(imported.conflicts, ["local"]);
        assert.strictEqual(imported.groupIds["same-members"], "canonical");
        assert.deepStrictEqual(
          imported.snapshot.groups.map((entry) => [entry.id, entry.members.length]),
          [
            ["canonical", 1],
            ["local", 1],
          ],
        );
        const deleted = yield* service.edit({
          expectedRevision: imported.snapshot.revision,
          edits: [{ type: "delete", id: "local" }],
        });
        const repeated = yield* service.importGroups(input);
        assert.strictEqual(repeated.snapshot.revision, deleted.revision);
        assert.deepStrictEqual(
          repeated.snapshot.groups.map((entry) => entry.id),
          ["canonical"],
        );
      }).pipe(Effect.provide(Groups.layer));
    }).pipe(Effect.provide(dependencies)),
  );

  it.effect("refuses reads and writes on a non-authority host", () =>
    Effect.gen(function* () {
      yield* migration;
      yield* Effect.gen(function* () {
        const service = yield* Groups.SharedThreadGroups;
        assert.strictEqual(
          (yield* service.edit({ expectedRevision: 0, edits: [] }).pipe(Effect.flip)).reason,
          "unavailable",
        );
        assert.strictEqual((yield* snapshot(service).pipe(Effect.flip)).reason, "unavailable");
        assert.strictEqual(
          Groups.clientError(
            new SharedThreadGroupsError({
              reason: "storage",
              cause: new Error("private SQL payload"),
            }),
          ).cause,
          undefined,
        );
      }).pipe(
        Effect.provide(
          Groups.layer.pipe(
            Layer.provide(ServerSettings.layerTest({ threadGroupsAuthorityEnvironmentId: null })),
          ),
        ),
      );
    }).pipe(Effect.provide(dependencies)),
  );
});
