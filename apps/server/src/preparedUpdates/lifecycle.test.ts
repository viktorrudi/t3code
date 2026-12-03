import { vi } from "vite-plus/test";
import * as DateTime from "effect/DateTime";
import * as SqlClient from "effect/sql/SqlClient";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import { PreparedUpdateStore, manifestDigest } from "./store.ts";
import { expect, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { EnvironmentId } from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as Config from "../config.ts";
import * as Environment from "../environment/ServerEnvironment.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as PreparedUpdates from "./PreparedUpdates.ts";
import { PreparedUpdateAdmission, notify } from "./admission.ts";

it.effect("disposes the idle update watcher and wake queue during server shutdown", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const baseDir = yield* fs.makeTempDirectoryScoped();
    const subscribed = yield* Deferred.make<void>();
    const gate = yield* PreparedUpdateAdmission;
    const dependencies = Layer.mergeAll(
      Config.layerTest(baseDir, baseDir),
      Layer.succeed(Environment.ServerEnvironmentIdentity, {
        getEnvironmentId: Effect.succeed(EnvironmentId.make("fixture-shutdown")),
      }),
      Layer.mock(EventSink.EventSinkV2)({
        latestSequence: () => Effect.succeed(0),
        stream: () =>
          Stream.fromEffect(Deferred.succeed(subscribed, undefined)).pipe(
            Stream.flatMap(() => Stream.never),
          ),
      }),
      NodeSqliteClient.layer({ filename: ":memory:" }),
    );
    yield* Effect.scoped(
      Effect.gen(function* () {
        const service = yield* PreparedUpdates.PreparedUpdates;
        const status = yield* service.status;
        expect(status.offer).toBeNull();
        expect(status.blockers).toBe(0);
        yield* Deferred.await(subscribed);
      }).pipe(Effect.provide(PreparedUpdates.layer.pipe(Layer.provide(dependencies)))),
    );
    expect(gate.wake).toBe(Effect.void);
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect("a partial handoff write keeps new work fenced until the unclaimed lease expires", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const baseDir = yield* fs.makeTempDirectoryScoped();
    const environmentId = EnvironmentId.make("fixture-no-supervisor");
    const directory = `${baseDir}/prepared-updates`;
    yield* fs.makeDirectory(directory);
    const store = new PreparedUpdateStore(directory, environmentId);
    const offer = {
      offerId: "fixture",
      environmentId,
      sourceCommit: "a".repeat(40),
      upstreamCommit: "b".repeat(40),
      upstreamTag: "v0.1.11",
      adapterId: "source-macos" as const,
      platform: "darwin",
      arch: "arm64",
      artifactPath: "/fixture/artifact",
      artifactSha256: "c".repeat(64),
      previousFingerprint: "previous",
      targetFingerprint: "target",
      verification: "fixture",
    };
    yield* Effect.promise(() => store.write("offer.json", offer));
    yield* Effect.promise(() =>
      store.write("adapter.json", {
        protocol: 1,
        expiresAt: DateTime.toEpochMillis(DateTime.nowUnsafe()) + 20_000,
        environmentId,
        adapterId: offer.adapterId,
      }),
    );
    const dependencies = Layer.mergeAll(
      Config.layerTest(baseDir, baseDir),
      Layer.succeed(Environment.ServerEnvironmentIdentity, {
        getEnvironmentId: Effect.succeed(environmentId),
      }),
      Layer.mock(EventSink.EventSinkV2)({
        latestSequence: () => Effect.succeed(0),
        stream: () => Stream.never,
      }),
    );
    yield* Effect.scoped(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        for (const table of ["runs", "runtime_requests"])
          yield* sql.unsafe(`CREATE TABLE orchestration_v2_projection_${table} (status TEXT)`);
        yield* sql`CREATE TABLE orchestration_v2_projection_subagents (status TEXT, completion_delivery_state TEXT)`;
        yield* sql`CREATE TABLE orchestration_v2_projection_provider_threads (payload_json TEXT)`;
        yield* sql`CREATE TABLE orchestration_v2_effect_outbox (status TEXT)`;
        yield* sql`CREATE TABLE scheduled_tasks (last_run_status TEXT)`;
        yield* sql`CREATE TABLE scheduled_task_webhook_pending (state TEXT)`;
        yield* Effect.gen(function* () {
          const service = yield* PreparedUpdates.PreparedUpdates;
          const originalWrite = PreparedUpdateStore.prototype.write;
          let failHandoff = true;
          const partialWrite = yield* Deferred.make<void>();
          let resumeFailure = () => {};
          using _failure = vi
            .spyOn(PreparedUpdateStore.prototype, "write")
            .mockImplementation(async function (this: PreparedUpdateStore, name, value) {
              if (name === "handoff.json" && failHandoff) {
                failHandoff = false;
                const resume = new Promise<void>((resolve) => {
                  resumeFailure = resolve;
                });
                Deferred.doneUnsafe(partialWrite, Effect.void);
                await resume;
                throw new Error("fixture handoff publication failed");
              }
              return originalWrite.call(this, name, value);
            });
          const watched = yield* Deferred.make<void>();
          const terminal = yield* fs
            .watch(directory, { onReady: () => Deferred.doneUnsafe(watched, Effect.void) })
            .pipe(
              Stream.mapEffect(() => Effect.promise(() => store.operation())),
              Stream.filter((operation) => operation?.phase === "failed"),
              Stream.runHead,
              Effect.forkChild,
            );
          yield* Deferred.await(watched);
          const handoffReady = yield* Deferred.make<void>();
          const handoff = yield* fs
            .watch(directory, { onReady: () => Deferred.doneUnsafe(handoffReady, Effect.void) })
            .pipe(
              Stream.mapEffect(() => service.status),
              Stream.filter((status) => status.operation?.phase === "installing"),
              Stream.runHead,
              Effect.forkChild,
            );
          yield* Deferred.await(handoffReady);
          yield* sql`INSERT INTO orchestration_v2_effect_outbox (status) VALUES ('running')`;
          yield* service.request({ offerId: offer.offerId, manifestSha256: manifestDigest(offer) });
          expect((yield* service.status).operation?.phase).toBe("waiting-for-idle");
          yield* sql`DELETE FROM orchestration_v2_effect_outbox`;
          yield* notify;
          yield* Deferred.await(partialWrite);
          yield* sql`INSERT INTO orchestration_v2_effect_outbox (status) VALUES ('running')`;
          yield* Effect.sync(() => resumeFailure());
          yield* Fiber.join(handoff);
          expect((yield* PreparedUpdateAdmission).release).not.toBeNull();
          expect((yield* service.status).blockers).toBe(1);
          expect(yield* Effect.promise(() => store.read("handoff.json"))).toBeNull();
          yield* TestClock.adjust("2 minutes");
          yield* Fiber.join(terminal);
          const status = yield* service.status;
          expect(status.operation?.phase).toBe("failed");
          expect(status.blockers).toBe(1);
          expect((yield* PreparedUpdateAdmission).release).toBeNull();
        }).pipe(Effect.provide(PreparedUpdates.layer.pipe(Layer.provide(dependencies))));
      }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
    );
  }).pipe(Effect.provide(NodeServices.layer)),
);
