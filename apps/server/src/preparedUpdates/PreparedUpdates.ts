// @effect-diagnostics nodeBuiltinImport:off -- Manifest files are shared with the external installation supervisor.
import * as NodePath from "node:path";
import {
  PreparedUpdateError,
  type PreparedUpdateStatus,
  type PreparedUpdateOperation,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as FileSystem from "effect/FileSystem";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Option from "effect/Option";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import * as Config from "../config.ts";
import * as Environment from "../environment/ServerEnvironment.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import { forkParked } from "../serverActivation.ts";
import { PreparedUpdateAdmission } from "./admission.ts";
import { manifestDigest, PreparedUpdateStore, terminalOperation } from "./store.ts";

export class PreparedUpdates extends Context.Service<
  PreparedUpdates,
  {
    readonly status: Effect.Effect<PreparedUpdateStatus, PreparedUpdateError>;
    readonly request: (input: {
      readonly offerId: string;
      readonly manifestSha256: string;
    }) => Effect.Effect<PreparedUpdateOperation, PreparedUpdateError>;
    readonly cancel: (
      operationId: string,
    ) => Effect.Effect<PreparedUpdateOperation, PreparedUpdateError>;
  }
>()("t3/preparedUpdates/PreparedUpdates") {}

export const readBlockers = Effect.fn("PreparedUpdates.blockers")(function* (
  sql: SqlClient.SqlClient,
) {
  return yield* sql<{ count: number }>`
    SELECT (
      (SELECT count(*) FROM orchestration_v2_projection_runs WHERE status IN ('queued','preparing','starting','running','waiting')) +
      (SELECT count(*) FROM orchestration_v2_projection_subagents
        WHERE status IN ('pending','starting','running','waiting')
          OR completion_delivery_state IN ('pending','claimed')) +
      (SELECT count(*) FROM orchestration_v2_projection_runtime_requests WHERE status IN ('pending','waiting')) +
      (SELECT count(*) FROM orchestration_v2_effect_outbox WHERE status IN ('pending','running')) +
      (SELECT count(*) FROM scheduled_tasks WHERE last_run_status = 'running') +
      (SELECT count(*) FROM scheduled_task_webhook_pending WHERE state NOT IN ('delivered','cancelled','failed')) +
      (SELECT count(*) FROM orchestration_v2_projection_provider_threads AS provider,
        json_each(provider.payload_json, '$.pendingBackgroundTasks') AS task
        WHERE json_extract(task.value, '$.awaited') = 1 OR json_extract(task.value, '$.kind') IN ('subagent','background_task'))
    ) AS count
  `.pipe(
    Effect.map((rows) => rows[0]?.count ?? 0),
    Effect.mapError(
      () =>
        new PreparedUpdateError({ message: "Could not verify that environment work has drained." }),
    ),
  );
});

const make = Effect.gen(function* () {
  const config = yield* Config.ServerConfig;
  const scope = yield* Effect.scope;
  let unfinished = false;
  let currentOperationId: string | null = null;
  const expiryTimers = new Set<string>();
  const fs = yield* FileSystem.FileSystem;
  const identity = yield* Environment.ServerEnvironmentIdentity;
  const environmentId = yield* identity.getEnvironmentId;
  const sql = yield* SqlClient.SqlClient;
  const events = yield* EventSink.EventSinkV2;
  const gate = yield* PreparedUpdateAdmission;
  const lock = yield* Semaphore.make(1);
  const wake = yield* Queue.sliding<void>(1);
  gate.wake = Queue.offer(wake, undefined).pipe(Effect.asVoid);
  const store = new PreparedUpdateStore(
    NodePath.join(config.baseDir, "prepared-updates"),
    environmentId,
  );
  yield* fs.makeDirectory(store.directory, { recursive: true });
  const io = <A>(run: () => Promise<A>) =>
    Effect.tryPromise({
      try: run,
      catch: (cause) =>
        new PreparedUpdateError({
          message: cause instanceof Error ? cause.message : "Could not read the prepared update.",
        }),
    });
  const blockers = readBlockers(sql);
  const release = Effect.gen(function* () {
    if (gate.release !== null) {
      yield* Deferred.succeed(gate.release, undefined);
      gate.release = null;
    }
  });
  const scheduleExpiry = Effect.fn("PreparedUpdates.scheduleExpiry")(function* (
    operation: PreparedUpdateOperation,
  ) {
    if (
      (operation.phase !== "installing" && operation.phase !== "verifying") ||
      operation.handoffExpiresAt === null ||
      expiryTimers.has(operation.operationId)
    )
      return;
    expiryTimers.add(operation.operationId);
    const now = yield* Clock.currentTimeMillis;
    yield* Effect.sleep(Duration.millis(Math.max(0, operation.handoffExpiresAt - now))).pipe(
      Effect.andThen(
        Effect.whileLoop({
          while: () => unfinished && currentOperationId === operation.operationId,
          body: () => Queue.offer(wake, undefined).pipe(Effect.andThen(Effect.sleep("5 seconds"))),
          step: () => {},
        }),
      ),
      Effect.forkIn(scope),
    );
  });
  const reconcile = Effect.fn("PreparedUpdates.reconcile")(function* () {
    const operation = yield* io(() => store.reconcile());
    currentOperationId = operation?.operationId ?? null;
    unfinished = operation !== null && !terminalOperation(operation);
    if (!unfinished) yield* release;
    return operation;
  });
  const advance = Effect.suspend(() =>
    !unfinished
      ? Effect.void
      : lock.withPermit(
          gate.lock.withPermit(
            Effect.gen(function* () {
              let operation = yield* reconcile();
              if (operation?.phase === "installing" || operation?.phase === "verifying") {
                const now = yield* Clock.currentTimeMillis;
                operation = yield* io(() => store.expireHandoff(now));
                unfinished = operation !== null && !terminalOperation(operation);
                if (!unfinished) {
                  yield* release;
                  return;
                }
              }
              if (operation === null || terminalOperation(operation)) return;
              if (operation.phase === "installing" || operation.phase === "verifying") {
                yield* scheduleExpiry(operation);
                gate.release ??= yield* Deferred.make<void>();
                const handedOffOperation = operation;
                if (
                  operation.phase === "installing" &&
                  !(yield* io(() => store.handoffMatches(handedOffOperation)))
                ) {
                  if ((yield* blockers) > 0) return;
                  yield* io(() => store.handoff());
                }
                return;
              }
              if (gate.release !== null) yield* release;
              if ((yield* blockers) > 0) return;
              gate.release ??= yield* Deferred.make<void>();
              const now = yield* Clock.currentTimeMillis;
              const handedOff = yield* io(() => store.handoff(now)).pipe(
                Effect.onError(() =>
                  Effect.gen(function* () {
                    const saved = yield* io(() => store.operation()).pipe(Effect.option);
                    if (Option.isSome(saved) && saved.value?.phase === "waiting-for-idle") {
                      yield* release;
                    } else {
                      yield* scheduleExpiry(
                        Option.isSome(saved) &&
                          saved.value !== null &&
                          saved.value.phase === "installing"
                          ? saved.value
                          : { ...operation, phase: "installing", handoffExpiresAt: now + 120_000 },
                      );
                    }
                  }),
                ),
              );
              yield* scheduleExpiry(handedOff);
            }),
          ),
        ),
  );
  const resumed = yield* io(() => store.reconcile());
  currentOperationId = resumed?.operationId ?? null;
  unfinished = resumed !== null && !terminalOperation(resumed);
  if (resumed !== null) yield* scheduleExpiry(resumed);
  if (resumed?.phase === "installing" || resumed?.phase === "verifying")
    gate.release ??= yield* Deferred.make<void>();
  const sequence = yield* events.latestSequence();
  yield* Stream.merge(
    events.stream({ afterSequence: sequence, bounded: false }).pipe(Stream.map(() => undefined)),
    Stream.merge(
      Stream.fromQueue(wake),
      fs.watch(store.directory).pipe(Stream.map(() => undefined)),
    ),
  ).pipe(
    Stream.runForEach(() =>
      advance.pipe(
        Effect.catch((error) => Effect.logWarning("Prepared update remains pending", error)),
      ),
    ),
    forkParked,
  );
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      gate.wake = Effect.void;
    }).pipe(Effect.andThen(Queue.shutdown(wake))),
  );
  yield* Queue.offer(wake, undefined);

  return PreparedUpdates.of({
    status: lock.withPermit(
      Effect.gen(function* () {
        const operation = yield* reconcile();
        const offer = yield* io(() => store.offer());
        let count = 0;
        if (offer !== null || operation !== null) count = yield* blockers;
        return {
          offer,
          operation,
          manifestSha256: offer === null ? null : manifestDigest(offer),
          mobileRelease: yield* io(() => store.mobileRelease(offer)),
          canCancel: yield* io(() => store.canCancel()),
          adapterReady: offer !== null && (yield* io(() => store.adapterReady(offer))),
          blockers: count,
        };
      }),
    ),
    request: Effect.fn("PreparedUpdates.request")(function* (input) {
      const result = yield* lock.withPermit(
        io(() => store.request(input.offerId, input.manifestSha256)),
      );
      currentOperationId = result.operationId;
      unfinished = !terminalOperation(result);
      yield* Queue.offer(wake, undefined);
      return result;
    }),
    cancel: Effect.fn("PreparedUpdates.cancel")(function* (operationId) {
      return yield* lock.withPermit(
        Effect.gen(function* () {
          const result = yield* io(() => store.cancel(operationId));
          unfinished = false;
          yield* release;
          return result;
        }),
      );
    }),
  });
});
export const layer = Layer.effect(PreparedUpdates, make);
