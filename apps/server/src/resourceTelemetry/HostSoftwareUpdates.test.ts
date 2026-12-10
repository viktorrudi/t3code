import { assert, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { ChildProcessSpawner } from "effect/process";

import * as ProcessRunner from "../processRunner.ts";
import * as HostSoftwareUpdates from "./HostSoftwareUpdates.ts";

it.effect("checks cached APT metadata without blocking reads and refreshes after six hours", () =>
  Effect.gen(function* () {
    const started = yield* Deferred.make<void>();
    const release = yield* Deferred.make<void>();
    const completed = yield* Deferred.make<void>();
    let calls = 0;
    const testLayer = HostSoftwareUpdates.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          Layer.succeed(HostProcess.Platform, "linux"),
          FileSystem.layerNoop({
            readFileString: () => Effect.succeed("ID=ubuntu\nID_LIKE=debian\n"),
            exists: () => Effect.succeed(false),
          }),
          Layer.succeed(ProcessRunner.ProcessRunner, {
            run: (input) =>
              Effect.gen(function* () {
                calls++;
                assert.strictEqual(input.command, "/usr/bin/apt-get");
                assert.isTrue(input.args.includes("--simulate"));
                assert.isTrue(input.args.includes("Debug::NoLocking=1"));
                assert.strictEqual(input.env?.LC_ALL, "C");
                yield* Deferred.succeed(started, undefined);
                yield* Deferred.await(release);
                yield* Deferred.succeed(completed, undefined);
                return {
                  stdout: `${calls === 1 ? 12 : 0} upgraded, 0 newly installed, 0 to remove and 0 not upgraded.\n`,
                  stderr: "",
                  code: ChildProcessSpawner.ExitCode(0),
                  timedOut: false,
                  stdoutTruncated: false,
                  stderrTruncated: false,
                  stdoutInvalidUtf8: false,
                  stderrInvalidUtf8: false,
                };
              }),
          }),
        ),
      ),
    );
    yield* Effect.gen(function* () {
      const updates = yield* HostSoftwareUpdates.HostSoftwareUpdates;
      yield* Deferred.await(started);
      assert.isNull(yield* updates.read);
      yield* Deferred.succeed(release, undefined);
      yield* Deferred.await(completed);
      // TestClock waits for background fibers to settle at their scheduled sleep.
      yield* TestClock.adjust("0 millis");
      assert.strictEqual((yield* updates.read)?.availableCount, 12);
      yield* TestClock.adjust("5 hours");
      assert.strictEqual(calls, 1);
      yield* TestClock.adjust("1 hour");
      assert.strictEqual(calls, 2);
      assert.strictEqual((yield* updates.read)?.availableCount, 0);
    }).pipe(Effect.provide(testLayer));
  }),
);

it.effect("distinguishes macOS updates, no updates, failed checks and reboot requirements", () =>
  Effect.gen(function* () {
    for (const [platform, stdout, stderr, code, reboot, count] of [
      ["darwin", "Software Update Tool\n * Label: macOS Tahoe 26.2-25C56\n", "", 0, false, 1],
      ["darwin", "Software Update Tool\n", "No new software available.\n", 0, false, 0],
      ["darwin", "Software Update Tool\n", "network unavailable", 1, false, null],
      ["linux", "unexpected output", "", 0, true, null],
      ["linux", "0 upgraded, 0 newly installed, 0 to remove and 0 not upgraded.\n", "", 0, true, 0],
    ] as const) {
      const testLayer = HostSoftwareUpdates.layer.pipe(
        Layer.provide(
          Layer.mergeAll(
            Layer.succeed(HostProcess.Platform, platform),
            FileSystem.layerNoop({
              readFileString: () => Effect.succeed("ID=debian\n"),
              exists: (path) => Effect.succeed(path === "/var/run/reboot-required" && reboot),
            }),
            Layer.succeed(ProcessRunner.ProcessRunner, {
              run: () =>
                Effect.succeed({
                  stdout,
                  stderr,
                  code: ChildProcessSpawner.ExitCode(code),
                  timedOut: false,
                  stdoutTruncated: false,
                  stderrTruncated: false,
                  stdoutInvalidUtf8: false,
                  stderrInvalidUtf8: false,
                }),
            }),
          ),
        ),
      );
      yield* Effect.gen(function* () {
        const updates = yield* HostSoftwareUpdates.HostSoftwareUpdates;
        yield* TestClock.adjust("0 millis");
        assert.strictEqual((yield* updates.read)?.availableCount, count);
        assert.strictEqual((yield* updates.read)?.rebootRequired, reboot);
      }).pipe(Effect.provide(testLayer));
    }
  }),
);

it.effect(
  "includes Snap and affected firmware devices and retains known updates if another source fails",
  () =>
    Effect.gen(function* () {
      for (const mode of ["available", "partial", "empty"] as const) {
        const failApt = mode === "partial";
        const testLayer = HostSoftwareUpdates.layer.pipe(
          Layer.provide(
            Layer.mergeAll(
              Layer.succeed(HostProcess.Platform, "linux"),
              FileSystem.layerNoop({
                readFileString: () => Effect.succeed("ID=ubuntu\n"),
                exists: (path) => Effect.succeed(path !== "/var/run/reboot-required"),
              }),
              Layer.succeed(ProcessRunner.ProcessRunner, {
                run: (input) =>
                  Effect.succeed({
                    stdout:
                      mode === "empty"
                        ? input.command.endsWith("apt-get")
                          ? "0 upgraded, 0 newly installed, 0 to remove and 4 not upgraded.\n"
                          : ""
                        : input.command.endsWith("fwupdmgr")
                          ? JSON.stringify({
                              Devices: [
                                { Releases: [{}, {}] },
                                { Releases: [] },
                                { Releases: [{}] },
                              ],
                            })
                          : input.command.endsWith("snap")
                            ? "Name Version Rev Size Publisher Notes\nfirefox 1 1 1MB canonical -\ncore24 1 1 1MB canonical -\n"
                            : "4 upgraded, 0 newly installed, 0 to remove and 4 not upgraded.\n",
                    stderr:
                      mode === "empty" && input.command.endsWith("snap")
                        ? "All snaps up to date."
                        : "",
                    code: ChildProcessSpawner.ExitCode(
                      mode === "empty" && input.command.endsWith("fwupdmgr")
                        ? 2
                        : input.command.endsWith("apt-get") && failApt
                          ? 100
                          : 0,
                    ),
                    timedOut: false,
                    stdoutTruncated: false,
                    stderrTruncated: false,
                    stdoutInvalidUtf8: false,
                    stderrInvalidUtf8: false,
                  }),
              }),
            ),
          ),
        );
        yield* Effect.gen(function* () {
          const updates = yield* HostSoftwareUpdates.HostSoftwareUpdates;
          yield* TestClock.adjust("0 millis");
          assert.strictEqual(
            (yield* updates.read)?.availableCount,
            mode === "empty" ? 0 : failApt ? 4 : 8,
          );
          assert.strictEqual((yield* updates.read)?.checkFailed, failApt);
        }).pipe(Effect.provide(testLayer));
      }
    }),
);

it.effect("leaves unsupported hosts unknown without spawning a command", () =>
  Effect.gen(function* () {
    const updates = yield* HostSoftwareUpdates.HostSoftwareUpdates;
    assert.isNull(yield* updates.read);
    yield* TestClock.adjust("12 hours");
    assert.isNull(yield* updates.read);
  }).pipe(
    Effect.provide(
      HostSoftwareUpdates.layer.pipe(
        Layer.provide(
          Layer.mergeAll(
            Layer.succeed(HostProcess.Platform, "win32"),
            FileSystem.layerNoop({}),
            Layer.succeed(ProcessRunner.ProcessRunner, {
              run: () => Effect.die("unsupported host spawned"),
            }),
          ),
        ),
      ),
    ),
  ),
);

it.effect(
  "retries failed scans after thirty minutes and resumes six-hour scans after recovery",
  () =>
    Effect.gen(function* () {
      let calls = 0;
      const testLayer = HostSoftwareUpdates.layer.pipe(
        Layer.provide(
          Layer.mergeAll(
            Layer.succeed(HostProcess.Platform, "darwin"),
            FileSystem.layerNoop({}),
            Layer.succeed(ProcessRunner.ProcessRunner, {
              run: () =>
                Effect.sync(() => ({
                  stdout: "",
                  stderr: "No new software available.",
                  code: ChildProcessSpawner.ExitCode(++calls === 1 ? 1 : 0),
                  timedOut: false,
                  stdoutTruncated: false,
                  stderrTruncated: false,
                  stdoutInvalidUtf8: false,
                  stderrInvalidUtf8: false,
                })),
            }),
          ),
        ),
      );
      yield* Effect.gen(function* () {
        const updates = yield* HostSoftwareUpdates.HostSoftwareUpdates;
        yield* TestClock.adjust("0 millis");
        assert.isTrue((yield* updates.read)?.checkFailed);
        yield* TestClock.adjust("29 minutes");
        assert.strictEqual(calls, 1);
        yield* TestClock.adjust("1 minute");
        assert.strictEqual(calls, 2);
        assert.isFalse((yield* updates.read)?.checkFailed);
        yield* TestClock.adjust("5 hours");
        assert.strictEqual(calls, 2);
        yield* TestClock.adjust("1 hour");
        assert.strictEqual(calls, 3);
      }).pipe(Effect.provide(testLayer));
    }),
);
