import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

interface Admission {
  readonly lock: Semaphore.Semaphore;
  release: Deferred.Deferred<void> | null;
  wake: Effect.Effect<void>;
}

// A process-wide gate also covers provider starts in separately constructed RPC layers.
export class PreparedUpdateAdmission extends Context.Reference<Admission>(
  "t3/preparedUpdates/Admission",
  { defaultValue: () => ({ lock: Semaphore.makeUnsafe(1), release: null, wake: Effect.void }) },
) {}

export const notify = Effect.gen(function* () {
  yield* (yield* PreparedUpdateAdmission).wake;
});

export const withStart = Effect.fn("PreparedUpdates.admitStart")(function* <A, E, R>(
  effect: Effect.Effect<A, E, R>,
) {
  const gate = yield* PreparedUpdateAdmission;
  const attempt: Effect.Effect<void> = Effect.suspend(() =>
    gate.lock
      .withPermit(Effect.sync(() => gate.release))
      .pipe(
        Effect.flatMap((release) =>
          release === null ? Effect.void : Deferred.await(release).pipe(Effect.andThen(attempt)),
        ),
      ),
  );
  yield* attempt;
  return yield* effect;
});

export class PreparedUpdateAdmissionClosedError extends Schema.TaggedError<PreparedUpdateAdmissionClosedError>()(
  "PreparedUpdateAdmissionClosedError",
  {},
) {
  override get message(): string {
    return "This environment is installing a prepared update. Retry after the update or recovery finishes.";
  }
}

const isAdmissionClosedError = Schema.is(PreparedUpdateAdmissionClosedError);

export const isAdmissionClosed = (error: unknown): boolean => {
  const seen = new Set<unknown>();
  while (Predicate.isObject(error) && !seen.has(error)) {
    if (isAdmissionClosedError(error)) return true;
    seen.add(error);
    error = error.cause;
  }
  return false;
};
