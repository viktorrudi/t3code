import type { HostResourcesSnapshot } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";

import * as ProcessRunner from "../processRunner.ts";

type Snapshot = NonNullable<HostResourcesSnapshot["softwareUpdates"]>;

const decodeFirmwareUpdates = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Struct({
      Devices: Schema.Array(
        Schema.Struct({ Releases: Schema.optional(Schema.Array(Schema.Unknown)) }),
      ),
    }),
  ),
);

export class HostSoftwareUpdates extends Context.Service<
  HostSoftwareUpdates,
  { readonly read: Effect.Effect<Snapshot | null> }
>()("t3/resourceTelemetry/HostSoftwareUpdates") {}

const make = Effect.fn("HostSoftwareUpdates.make")(function* () {
  const platform = yield* HostProcess.Platform;
  const fs = yield* FileSystem.FileSystem;
  const runner = yield* ProcessRunner.ProcessRunner;
  const latest = yield* Ref.make<Snapshot | null>(null);
  const readFile = (path: string) => fs.readFileString(path).pipe(Effect.orElseSucceed(() => ""));
  const osRelease = platform === "linux" ? yield* readFile("/etc/os-release") : "";
  const apt = /^(?:ID|ID_LIKE)=["']?(?:[^\n"']*\s)?(?:ubuntu|debian)(?:\s|["']?$)/m.test(osRelease);
  if (platform !== "darwin" && !apt) return HostSoftwareUpdates.of({ read: Ref.get(latest) });

  const check = Effect.fn("HostSoftwareUpdates.check")(function* () {
    const checkedAt = DateTime.toEpochMillis(yield* DateTime.now);
    const rebootRequired = apt && (yield* fs.exists("/var/run/reboot-required"));
    const run = Effect.fn("HostSoftwareUpdates.run")(function* (
      command: string,
      args: ReadonlyArray<string>,
    ) {
      return yield* runner
        .run({
          command,
          args,
          env: { LC_ALL: "C", LANG: "C" },
          timeout: "2 minutes",
          maxOutputBytes: 256 * 1024,
        })
        .pipe(Effect.orElseSucceed(() => null));
    });
    const counts = yield* Effect.all(
      [
        Effect.gen(function* () {
          const result = yield* run(
            apt ? "/usr/bin/apt-get" : "/usr/sbin/softwareupdate",
            apt ? ["--simulate", "-o", "Debug::NoLocking=1", "dist-upgrade"] : ["--list"],
          );
          if (result === null || result.code !== 0) return null;
          if (apt) {
            const summary =
              /^(\d+) upgraded, \d+ newly installed, \d+ to remove and (\d+) not upgraded\./m.exec(
                result.stdout,
              );
            return summary ? Number(summary[1]) : null;
          }
          const labels = result.stdout.match(/^\s*\* Label: .+$/gm);
          return labels
            ? labels.length
            : /No new software available\./.test(result.stdout + result.stderr)
              ? 0
              : null;
        }),
        Effect.gen(function* () {
          if (!apt || !(yield* fs.exists("/usr/bin/snap"))) return 0;
          // snapd checks the store; six-hour scans share the same bounded background job.
          const result = yield* run("/usr/bin/snap", ["refresh", "--list"]);
          if (result === null || result.code !== 0) return null;
          if (/All snaps up to date\./.test(result.stdout + result.stderr)) return 0;
          const lines = result.stdout.trim().split("\n");
          return /^Name\s+Version\s+Rev\s+Size\s+Publisher\s+Notes\s*$/.test(lines[0] ?? "")
            ? lines.slice(1).filter((line) => line.trim() !== "").length
            : null;
        }),
        Effect.gen(function* () {
          if (!apt || !(yield* fs.exists("/usr/bin/fwupdmgr"))) return 0;
          const result = yield* run("/usr/bin/fwupdmgr", [
            "get-updates",
            "--json",
            "--no-metadata-check",
            "--no-unreported-check",
          ]);
          if (result === null || (result.code !== 0 && result.code !== 2)) return null;
          if (result.code === 2) return 0;
          return yield* decodeFirmwareUpdates(result.stdout).pipe(
            Effect.map(
              ({ Devices }) =>
                Devices.filter((device) => (device.Releases?.length ?? 0) > 0).length,
            ),
            Effect.orElseSucceed(() => null),
          );
        }),
      ],
      { concurrency: "unbounded" },
    );
    const checkFailed = counts.some((count) => count === null || !Number.isSafeInteger(count));
    const knownCount = counts.reduce<number>(
      (sum, count) => sum + (count !== null && Number.isSafeInteger(count) ? count : 0),
      0,
    );
    const availableCount = checkFailed && knownCount === 0 ? null : knownCount;
    yield* Ref.set(latest, { checkedAt, availableCount, rebootRequired, checkFailed });
  });

  // OS scans can take minutes; resource reads only observe the last completed check.
  yield* Effect.gen(function* () {
    while (true) {
      yield* check().pipe(
        Effect.catch(() =>
          Effect.gen(function* () {
            yield* Ref.set(latest, {
              checkedAt: DateTime.toEpochMillis(yield* DateTime.now),
              availableCount: null,
              rebootRequired: false,
              checkFailed: true,
            });
          }),
        ),
      );
      const snapshot = yield* Ref.get(latest);
      yield* Effect.sleep(snapshot?.checkFailed ? "30 minutes" : "6 hours");
    }
  }).pipe(Effect.forkScoped);
  return HostSoftwareUpdates.of({ read: Ref.get(latest) });
});

export const layer = Layer.effect(HostSoftwareUpdates, make());
