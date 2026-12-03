import * as DateTime from "effect/DateTime";
// @effect-diagnostics nodeBuiltinImport:off -- Disposable filesystem fixture for the external supervisor.
import { expect, it } from "@effect/vitest";
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { EnvironmentId, type PreparedUpdateOffer } from "@t3tools/contracts";
import { manifestDigest, PreparedUpdateStore } from "./store.ts";
import { runPreparedUpdateSupervisor, type PreparedUpdateAdapter } from "./supervisor.ts";

async function fixture() {
  const directory = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-supervisor-"));
  const environmentId = EnvironmentId.make("fixture-supervisor");
  const artifactPath = NodePath.join(directory, "artifact");
  await NodeFSP.writeFile(artifactPath, "verified fixture");
  const offer: PreparedUpdateOffer = {
    offerId: "fixture",
    environmentId,
    sourceCommit: "a".repeat(40),
    upstreamCommit: "b".repeat(40),
    upstreamTag: "v0.1.11",
    adapterId: "source-macos",
    platform: "fixture-platform",
    arch: "fixture-arch",
    artifactPath,
    artifactSha256: NodeCrypto.createHash("sha256").update("verified fixture").digest("hex"),
    previousFingerprint: "previous",
    targetFingerprint: "target",
    verification: "fixture",
  };
  const store = new PreparedUpdateStore(directory, environmentId);
  await store.write("offer.json", offer);
  await store.write("adapter.json", {
    protocol: 1,
    expiresAt: DateTime.toEpochMillis(DateTime.nowUnsafe()) + 20_000,
    environmentId,
    adapterId: offer.adapterId,
  });
  const operation = await store.request(offer.offerId, manifestDigest(offer));
  await store.handoff();
  const state = {
    fingerprint: "previous",
    running: true,
    publishes: 0,
    starts: 0,
    stops: 0,
    rollbacks: 0,
    rejectTarget: false,
  };
  const adapter: PreparedUpdateAdapter = {
    adapterId: "source-macos",
    preflight: async () => {},
    fingerprint: async () => state.fingerprint,
    ready: async () => {
      if (!state.running || (state.rejectTarget && state.fingerprint === "target"))
        throw new Error("not ready");
      return { environmentId, fingerprint: state.fingerprint };
    },
    stop: async () => {
      if (state.running) state.stops++;
      state.running = false;
    },
    snapshot: async () => {},
    publish: async () => {
      state.publishes++;
      state.fingerprint = "target";
    },
    start: async () => {
      if (!state.running) state.starts++;
      state.running = true;
    },
    rollback: async () => {
      state.rollbacks++;
      state.fingerprint = "previous";
    },
  };
  return {
    directory,
    environmentId,
    offer,
    operation,
    store,
    state,
    adapter,
    platform: offer.platform,
    arch: offer.arch,
  };
}

it.each(["preflight", "stopping", "publishing", "starting", "verifying", "complete"] as const)(
  "recovers the durable %s checkpoint without publishing or starting twice",
  async (stage) => {
    const f = await fixture();
    try {
      await f.store.write("supervisor-state.json", {
        operationId: f.operation.operationId,
        manifestSha256: manifestDigest(f.offer),
        attempts: 1,
        stage,
      });
      if (stage !== "preflight") f.state.running = false;
      if (["starting", "verifying", "complete"].includes(stage)) f.state.fingerprint = "target";
      if (stage === "verifying" || stage === "complete") f.state.running = true;
      const result = await runPreparedUpdateSupervisor(f);
      expect(result.phase).toBe("installed");
      expect(f.state.fingerprint).toBe("target");
      const counts = [f.state.publishes, f.state.starts, f.state.stops];
      expect((await runPreparedUpdateSupervisor(f)).phase).toBe("installed");
      expect([f.state.publishes, f.state.starts, f.state.stops]).toEqual(counts);
    } finally {
      await NodeFSP.rm(f.directory, { recursive: true, force: true });
    }
  },
);

it.each([false, true])(
  "rolls back a failed trial and verifies the previous runtime (recovery interrupted: %s)",
  async (interruptRecovery) => {
    const f = await fixture();
    try {
      f.state.rejectTarget = true;
      if (interruptRecovery) {
        await expect(
          runPreparedUpdateSupervisor({
            ...f,
            adapter: {
              ...f.adapter,
              rollback: async () => {
                throw new Error("fixture rollback failed");
              },
            },
          }),
        ).rejects.toThrow("fixture rollback failed");
        expect(await f.store.read("supervisor-state.json")).toMatchObject({
          operationId: f.operation.operationId,
          stage: "restoring",
          recoveryFailure: "rollback",
        });
        expect((await f.store.reconcile())?.phase).toBe("verifying");
        expect((await f.store.expireHandoff(Number.MAX_SAFE_INTEGER))?.message).toContain(
          "recovery failed",
        );
      }
      const result = await runPreparedUpdateSupervisor(f);
      expect(result.phase).toBe("rolled-back");
      expect(result.observedFingerprint).toBe("previous");
      expect(f.state.running).toBe(true);
      expect(f.state.rollbacks).toBe(1);
      expect((await f.store.reconcile())?.phase).toBe("rolled-back");
    } finally {
      await NodeFSP.rm(f.directory, { recursive: true, force: true });
    }
  },
);

it("aborts a refused stop only after proving and verifying the untouched baseline", async () => {
  const f = await fixture();
  let stopCalls = 0;
  try {
    const adapter = {
      ...f.adapter,
      canAbortBeforeStop: async () => true,
      stop: async () => {
        stopCalls++;
        throw new Error("active work before stop");
      },
    };
    const result = await runPreparedUpdateSupervisor({ ...f, adapter });
    expect(result).toMatchObject({
      phase: "failed",
      message: "active work before stop",
      observedFingerprint: "previous",
    });
    expect(stopCalls).toBe(1);
    expect([f.state.stops, f.state.rollbacks, f.state.starts, f.state.publishes]).toEqual([
      0, 0, 0, 0,
    ]);
    expect((await f.store.reconcile())?.phase).toBe("failed");
    expect((await runPreparedUpdateSupervisor({ ...f, adapter })).phase).toBe("failed");
    expect(stopCalls).toBe(1);
  } finally {
    await NodeFSP.rm(f.directory, { recursive: true, force: true });
  }
});

it.each([undefined, false])(
  "keeps rollback when an untouched baseline is not proven (%s)",
  async (untouched) => {
    const f = await fixture();
    let stopCalls = 0;
    try {
      const adapter = {
        ...f.adapter,
        ...(untouched === undefined ? {} : { canAbortBeforeStop: async () => untouched }),
        stop: async () => {
          stopCalls++;
          if (stopCalls === 1) throw new Error("stop interrupted");
          await f.adapter.stop();
        },
      };
      expect((await runPreparedUpdateSupervisor({ ...f, adapter })).phase).toBe("rolled-back");
      expect(stopCalls).toBe(2);
      expect(f.state.rollbacks).toBe(1);
      expect(f.state.starts).toBe(1);
    } finally {
      await NodeFSP.rm(f.directory, { recursive: true, force: true });
    }
  },
);

it.each(["proof", "readiness", "identity", "fingerprint"] as const)(
  "holds a refused stop without a terminal receipt when %s cannot verify the baseline",
  async (failure) => {
    const f = await fixture();
    let stopRefused = false;
    try {
      const adapter = {
        ...f.adapter,
        canAbortBeforeStop: async () => {
          if (failure === "proof") throw new Error("proof unavailable");
          return true;
        },
        stop: async () => {
          stopRefused = true;
          throw new Error("active work before stop");
        },
        ready: async () => {
          if (stopRefused && failure === "readiness") throw new Error("baseline not ready");
          return {
            environmentId:
              stopRefused && failure === "identity" ? EnvironmentId.make("other") : f.environmentId,
            fingerprint: "previous",
          };
        },
        fingerprint: async () =>
          stopRefused && failure === "fingerprint" ? "unknown" : "previous",
      };
      await expect(runPreparedUpdateSupervisor({ ...f, adapter })).rejects.toThrow();
      expect(await f.store.read("receipt.json")).toBeNull();
      expect((await f.store.reconcile())?.phase).toBe("installing");
      expect([f.state.rollbacks, f.state.starts, f.state.publishes]).toEqual([0, 0, 0]);
    } finally {
      await NodeFSP.rm(f.directory, { recursive: true, force: true });
    }
  },
);

it("rejects changed artifacts before stopping and refuses a superseded handoff", async () => {
  const f = await fixture();
  try {
    await NodeFSP.writeFile(f.offer.artifactPath, "changed");
    expect((await runPreparedUpdateSupervisor(f)).phase).toBe("failed");
    expect(f.state.stops).toBe(0);
    await f.store.write("operation.json", { ...f.operation, operationId: "replacement" });
    await expect(runPreparedUpdateSupervisor(f)).rejects.toThrow("superseded");
    expect(f.state.stops).toBe(0);
  } finally {
    await NodeFSP.rm(f.directory, { recursive: true, force: true });
  }
});

it("serializes cancellation and expiry against a supervisor claim without blocking the client", async () => {
  const f = await fixture();
  let enter = () => {};
  let release = () => {};
  const entered = new Promise<void>((resolve) => {
    enter = resolve;
  });
  const resume = new Promise<void>((resolve) => {
    release = resolve;
  });
  const adapter = {
    ...f.adapter,
    preflight: async () => {
      enter();
      await resume;
    },
  };
  const running = runPreparedUpdateSupervisor({ ...f, adapter });
  try {
    await entered;
    const deadline = (await f.store.operation())!.handoffExpiresAt!;
    expect((await f.store.expireHandoff(deadline))?.phase).toBe("installing");
    await expect(f.store.cancel(f.operation.operationId)).rejects.toThrow("locked");
    release();
    expect((await running).phase).toBe("installed");
  } finally {
    release();
    await running;
    await NodeFSP.rm(f.directory, { recursive: true, force: true });
  }
});

it.each(["installing", "installed"] as const)(
  "does not reuse an unverified target receipt from a %s operation",
  async (phase) => {
    const f = await fixture();
    try {
      await f.store.write("operation.json", { ...(await f.store.operation())!, phase });
      await f.store.write("receipt.json", {
        ...(await f.store.operation())!,
        phase: "installed",
        previousFingerprint: f.offer.previousFingerprint,
        targetFingerprint: f.offer.targetFingerprint,
        observedFingerprint: f.offer.previousFingerprint,
      });
      await expect(runPreparedUpdateSupervisor(f)).rejects.toThrow("target build");
      expect(f.state.stops).toBe(0);
    } finally {
      await NodeFSP.rm(f.directory, { recursive: true, force: true });
    }
  },
);
