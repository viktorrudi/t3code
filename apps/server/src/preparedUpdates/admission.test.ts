import { expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Ref from "effect/Ref";
import * as Semaphore from "effect/Semaphore";
import { PreparedUpdateAdmission, withStart } from "./admission.ts";

it.effect("a fenced provider start stays pending until verified recovery releases admission", () =>
  Effect.gen(function* () {
    const release = yield* Deferred.make<void>();
    const lock = yield* Semaphore.make(1);
    const observed = yield* Deferred.make<void>();
    const starts = yield* Ref.make(0);
    const gate = { lock, release: release as Deferred.Deferred<void> | null, wake: Effect.void };
    const start = yield* withStart(Ref.update(starts, (count) => count + 1)).pipe(
      Effect.provideService(PreparedUpdateAdmission, gate),
      Effect.forkChild,
    );
    // The pending start released the admission lock before awaiting the supervisor.
    yield* lock.withPermit(Deferred.succeed(observed, undefined));
    yield* Deferred.await(observed);
    expect(yield* Ref.get(starts)).toBe(0);
    gate.release = null;
    yield* Deferred.succeed(release, undefined);
    yield* Fiber.join(start);
    expect(yield* Ref.get(starts)).toBe(1);
  }),
);

it.effect(
  "independent provider starts run concurrently without holding the host maintenance lock",
  () =>
    Effect.gen(function* () {
      const firstEntered = yield* Deferred.make<void>();
      const secondEntered = yield* Deferred.make<void>();
      const finish = yield* Deferred.make<void>();
      const lock = yield* Semaphore.make(1);
      const gate = { lock, release: null, wake: Effect.void };
      const first = yield* withStart(
        Deferred.succeed(firstEntered, undefined).pipe(Effect.andThen(Deferred.await(finish))),
      ).pipe(Effect.provideService(PreparedUpdateAdmission, gate), Effect.forkChild);
      yield* Deferred.await(firstEntered);
      const second = yield* withStart(
        Deferred.succeed(secondEntered, undefined).pipe(Effect.andThen(Deferred.await(finish))),
      ).pipe(Effect.provideService(PreparedUpdateAdmission, gate), Effect.forkChild);
      yield* Deferred.await(secondEntered);
      const statusRead = yield* lock.withPermit(Effect.succeed("available"));
      expect(statusRead).toBe("available");
      yield* Deferred.succeed(finish, undefined);
      yield* Fiber.join(first);
      yield* Fiber.join(second);
    }),
);
