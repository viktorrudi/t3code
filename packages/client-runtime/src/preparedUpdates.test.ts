import { EnvironmentId, type PreparedUpdateStatus } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { describe, expect, it } from "vite-plus/test";
import { preparedUpdateView } from "./preparedUpdates.ts";

const environmentId = EnvironmentId.make("host");
const status: PreparedUpdateStatus = {
  offer: {
    environmentId,
    offerId: "prepared-build",
    sourceCommit: "a".repeat(40),
    upstreamCommit: "b".repeat(40),
    upstreamTag: "v1",
    adapterId: "source-macos",
    platform: "darwin",
    arch: "x64",
    artifactPath: "/build",
    artifactSha256: "c".repeat(64),
    previousFingerprint: "previous",
    targetFingerprint: "target",
    verification: "verified",
  },
  manifestSha256: "d".repeat(64),
  adapterReady: true,
  canCancel: true,
  mobileRelease: null,
  blockers: 2,
  operation: {
    environmentId,
    operationId: "operation",
    offerId: "prepared-build",
    sourceCommit: "a".repeat(40),
    manifestSha256: "d".repeat(64),
    phase: "waiting-for-idle",
    requestedAt: "2026-12-01T00:00:00Z",
    handoffExpiresAt: null,
    message: null,
  },
};

describe("prepared update presentation", () => {
  it.each([
    "waiting-for-idle",
    "installing",
    "verifying",
    "installed",
    "failed",
    "rolled-back",
    "cancelled",
  ] as const)("uses the confirmed %s phase and only offers a safe retry", (phase) => {
    const view = preparedUpdateView(
      AsyncResult.success({
        ...status,
        operation: { ...status.operation!, phase },
        canCancel: phase === "waiting-for-idle",
      }),
      environmentId,
      true,
    );
    expect(view.state).toBe(phase === "cancelled" ? "ready" : phase);
    expect(view.canRequest).toBe(
      phase === "failed" || phase === "rolled-back" || phase === "cancelled",
    );
    expect(view.canCancel).toBe(phase === "waiting-for-idle");
  });

  it.each(["installing", "verifying"] as const)(
    "shows a %s recovery diagnostic without offering another install",
    (phase) => {
      const view = preparedUpdateView(
        AsyncResult.success({
          ...status,
          canCancel: false,
          operation: { ...status.operation!, phase, message: "Operator recovery required" },
        }),
        environmentId,
        true,
      );
      expect(view.state).toBe("unavailable");
      expect(view.operation?.message).toBe("Operator recovery required");
      expect(view.canRequest).toBe(false);
      expect(view.canCancel).toBe(false);
    },
  );

  it("keeps the offered build while offline or a refresh fails, without reporting stale success", () => {
    const installed = AsyncResult.success({
      ...status,
      operation: { ...status.operation!, phase: "installed" as const },
    });
    const failed = AsyncResult.failureWithPrevious(Cause.fail(new Error("unavailable")), {
      previous: Option.some(installed),
    });
    for (const [result, connected, state] of [
      [installed, false, "offline"],
      [failed, true, "unavailable"],
    ] as const) {
      const view = preparedUpdateView(result, environmentId, connected);
      expect(view.state).toBe(state);
      expect(view.offer).toEqual(status.offer);
      expect(view.canRequest).toBe(false);
      expect(view.canCancel).toBe(false);
    }
  });

  it("distinguishes an initial read from no offer and disables a stale reconnect snapshot", () => {
    expect(preparedUpdateView(AsyncResult.initial(), environmentId, true).state).toBe("checking");
    const waiting = preparedUpdateView(
      AsyncResult.success(status, { waiting: true }),
      environmentId,
      true,
    );
    expect(waiting.canCancel).toBe(false);
    expect(waiting.canRequest).toBe(false);
  });

  it.each([
    { environmentId: EnvironmentId.make("other") },
    { offerId: "other" },
    { sourceCommit: "e".repeat(40) },
    { manifestSha256: "f".repeat(64) },
  ])("does not report another operation as installed: %j", (mismatch) => {
    const view = preparedUpdateView(
      AsyncResult.success({
        ...status,
        operation: { ...status.operation!, phase: "installed", ...mismatch },
      }),
      environmentId,
      true,
    );
    expect(view.state).toBe("ready");
    expect(view.operation).toBeNull();
  });

  it("keeps the operation outcome after its offer is removed", () => {
    const view = preparedUpdateView(
      AsyncResult.success({
        ...status,
        offer: null,
        manifestSha256: null,
        operation: { ...status.operation!, phase: "failed", message: "Artifact unavailable" },
      }),
      environmentId,
      true,
    );
    expect(view.state).toBe("failed");
    expect(view.operation?.sourceCommit).toBe(status.operation?.sourceCommit);
    expect(view.canRequest).toBe(false);
  });

  it("only offers cancellation when the server confirms the operation can be cancelled", () => {
    expect(
      preparedUpdateView(AsyncResult.success({ ...status, canCancel: false }), environmentId, true)
        .canCancel,
    ).toBe(false);
  });
});
