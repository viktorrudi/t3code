import { assert, it } from "@effect/vitest";
import {
  CommandId,
  EventId,
  ProjectId,
  MessageId,
  ProviderInstanceId,
  RunId,
  ThreadId,
  type OrchestrationV2AppThread,
  type OrchestrationV2Run,
} from "@t3tools/contracts";
import * as Deferred from "effect/Deferred";
import * as Fiber from "effect/Fiber";
import * as Semaphore from "effect/Semaphore";
import * as Result from "effect/Result";
import { PreparedUpdateAdmission } from "../preparedUpdates/admission.ts";
import { readBlockers } from "../preparedUpdates/PreparedUpdates.ts";
import * as SqlClient from "effect/sql/SqlClient";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { userFacingDispatchErrorMessage } from "./UserFacingErrors.ts";
import * as Sqlite from "../persistence/Sqlite.ts";
import * as EventSink from "./EventSink.ts";
import * as EventStore from "./EventStore.ts";
import * as ProjectionStore from "./ProjectionStore.ts";

const layer = EventSink.layer.pipe(
  Layer.provideMerge(Layer.merge(EventStore.layer, ProjectionStore.layer)),
  Layer.provideMerge(Sqlite.layerMemory),
);

const makeThread = (sourceId: ThreadId, now: DateTime.Utc): OrchestrationV2AppThread => ({
  id: sourceId,
  projectId: ProjectId.make("project"),
  title: "Source",
  createdBy: "user",
  creationSource: "web",
  providerInstanceId: ProviderInstanceId.make("codex"),
  modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5" },
  runtimeMode: "full-access",
  interactionMode: "default",
  branch: null,
  worktreePath: null,
  activeProviderThreadId: null,
  lineage: { rootThreadId: sourceId, parentThreadId: null, relationshipToParent: null },
  forkedFrom: null,
  createdAt: now,
  updatedAt: now,
  archivedAt: null,
  deletedAt: null,
  settledOverride: null,
  settledAt: null,
  snoozedUntil: null,
  snoozedAt: null,
  lastVisitedAt: null,
});

it.effect("rejects a planned fork whose source was deleted before it committed", () =>
  Effect.gen(function* () {
    const sink = yield* EventSink.EventSinkV2;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const now = yield* DateTime.now;
    const sourceId = ThreadId.make("fork-source");
    const targetId = ThreadId.make("fork-target");
    const source = makeThread(sourceId, now);
    yield* sink.write({
      events: [
        {
          id: EventId.make("source-created"),
          type: "thread.created",
          threadId: sourceId,
          occurredAt: now,
          payload: source,
        },
      ],
    });
    const plannedFork = {
      commandId: CommandId.make("fork"),
      commandType: "thread.fork",
      threadId: targetId,
      acceptedAt: now,
      effects: [],
      events: [
        {
          id: EventId.make("fork-created"),
          type: "thread.created" as const,
          threadId: targetId,
          occurredAt: now,
          payload: {
            ...source,
            id: targetId,
            forkedFrom: { type: "run" as const, threadId: sourceId, runId: RunId.make("run") },
          },
        },
      ],
    };
    yield* sink.write({
      events: [
        {
          id: EventId.make("source-deleted"),
          type: "thread.deleted",
          threadId: sourceId,
          occurredAt: now,
          payload: { ...source, deletedAt: now },
        },
      ],
    });
    const rejected = yield* sink.commitCommand(plannedFork);
    assert.equal(rejected.receipt.status, "rejected");
    assert.isFalse(rejected.committed);
    const replayed = yield* sink.commitCommand(plannedFork);
    assert.deepEqual(replayed.receipt, rejected.receipt);
    assert.isFalse(replayed.committed);
    const missing = yield* projections.getThread(targetId).pipe(Effect.flip);
    assert.instanceOf(missing, ProjectionStore.ProjectionStoreThreadNotFoundError);
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "orders new run admission with handoff and preserves accepted work and retry identities",
  () =>
    Effect.gen(function* () {
      const lock = yield* Semaphore.make(1);
      const release = yield* Deferred.make<void>();
      const gate = { lock, release: null as Deferred.Deferred<void> | null, wake: Effect.void };
      yield* Effect.gen(function* () {
        const sink = yield* EventSink.EventSinkV2;
        const sql = yield* SqlClient.SqlClient;
        const now = yield* DateTime.now;
        const threadId = ThreadId.make("admission-thread");
        yield* sink.write({
          events: [
            {
              id: EventId.make("admission-thread-created"),
              type: "thread.created",
              threadId,
              occurredAt: now,
              payload: makeThread(threadId, now),
            },
          ],
        });
        const command = (suffix: string) => {
          const runId = RunId.make(`admission-run:${suffix}`);
          const run: OrchestrationV2Run = {
            id: runId,
            threadId,
            ordinal: suffix === "before" ? 1 : 2,
            providerInstanceId: ProviderInstanceId.make("codex"),
            modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5" },
            providerThreadId: null,
            userMessageId: MessageId.make(`message:${suffix}`),
            rootNodeId: null,
            activeAttemptId: null,
            status: "queued",
            requestedAt: now,
            startedAt: null,
            completedAt: null,
            checkpointId: null,
            contextHandoffId: null,
          };
          return {
            commandId: CommandId.make(`admission-command:${suffix}`),
            commandType: "message.dispatch",
            threadId,
            acceptedAt: now,
            effects: [],
            events: [
              {
                id: EventId.make(`admission-event:${suffix}`),
                type: "run.created" as const,
                threadId,
                occurredAt: now,
                payload: run,
              },
            ],
          };
        };
        const before = command("before");
        const accepted = yield* sink.commitCommand(before);
        assert.isTrue(accepted.committed);
        assert.equal(yield* lock.withPermit(readBlockers(sql)), 1);
        yield* lock.take(1);
        const after = command("after");
        const raced = yield* sink.commitCommand(after).pipe(Effect.result, Effect.forkChild);
        gate.release = release;
        yield* lock.release(1);
        const refused = yield* Fiber.join(raced);
        assert.isTrue(Result.isFailure(refused));
        if (Result.isFailure(refused))
          assert.include(
            userFacingDispatchErrorMessage(refused.failure)!,
            "Retry after the update",
          );
        assert.equal(yield* readBlockers(sql), 1);
        const titleCommandId = CommandId.make("admission-title");
        const title = {
          commandId: titleCommandId,
          commandType: "thread.title.regenerate",
          threadId,
          acceptedAt: now,
          events: [
            {
              id: EventId.make("admission-title-event"),
              type: "thread.metadata-updated" as const,
              threadId,
              occurredAt: now,
              payload: { ...makeThread(threadId, now), title: "Updated" },
            },
          ],
          effects: [
            {
              id: "admission-title-effect",
              commandId: titleCommandId,
              threadId,
              request: {
                type: "thread-title.generate" as const,
                kind: { type: "regenerate" as const },
              },
            },
          ],
        };
        assert.isTrue(Result.isFailure(yield* sink.commitCommand(title).pipe(Effect.result)));
        assert.equal(yield* readBlockers(sql), 1);
        const stopCommandId = CommandId.make("admission-stop");
        const stopped = yield* sink.commitCommand({
          ...title,
          commandId: stopCommandId,
          commandType: "thread.stop",
          events: [{ ...title.events[0]!, id: EventId.make("admission-stop-event") }],
          effects: [
            {
              id: "admission-stop-effect",
              commandId: stopCommandId,
              threadId,
              request: { type: "delegated-tasks.stop" },
            },
          ],
        });
        assert.isTrue(stopped.committed);
        assert.equal(yield* readBlockers(sql), 2);
        yield* sql`UPDATE orchestration_v2_effect_outbox SET status = 'succeeded' WHERE effect_id = 'admission-stop-effect'`;
        const replayed = yield* sink.commitCommand(before);
        assert.isFalse(replayed.committed);
        assert.deepEqual(replayed.receipt, accepted.receipt);
        const completed = {
          ...before.events[0]!,
          id: EventId.make("completed"),
          type: "run.updated" as const,
          payload: { ...before.events[0]!.payload, status: "completed" as const, completedAt: now },
        };
        yield* sink.write({ events: [completed] });
        assert.equal(yield* readBlockers(sql), 0);
        gate.release = null;
        yield* Deferred.succeed(release, undefined);
        const retried = yield* sink.commitCommand(after);
        assert.isTrue(retried.committed);
        assert.isFalse((yield* sink.commitCommand(after)).committed);
        assert.equal(yield* readBlockers(sql), 1);
      }).pipe(Effect.provide(layer), Effect.provideService(PreparedUpdateAdmission, gate));
    }),
);
