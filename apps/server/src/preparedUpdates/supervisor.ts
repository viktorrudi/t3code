// @effect-diagnostics nodeBuiltinImport:off -- This coordinator runs outside the server and survives its shutdown.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as Schema from "effect/Schema";
import * as DateTime from "effect/DateTime";
import {
  PreparedUpdateOffer,
  PreparedUpdateOperation,
  PreparedUpdateReceipt,
  type EnvironmentId,
} from "@t3tools/contracts";
import { acquireServiceSelectionLock } from "../cloud/serviceSelectionLock.ts";
import {
  decodePreparedUpdateHandoff,
  manifestDigest,
  PreparedUpdateStore,
  verifyReceiptBuild,
} from "./store.ts";

const SupervisorState = Schema.Struct({
  operationId: Schema.String,
  manifestSha256: Schema.String,
  attempts: Schema.Int,
  recoveryFailure: Schema.optionalKey(
    Schema.Literals(["stop", "rollback", "start", "ready", "recording"]),
  ),
  stage: Schema.Literals([
    "preflight",
    "stopping",
    "publishing",
    "starting",
    "verifying",
    "restoring",
    "complete",
  ]),
});
const decodeReceipt = Schema.decodeUnknownSync(PreparedUpdateReceipt);
const decodeSupervisorState = Schema.decodeUnknownSync(SupervisorState);
type SupervisorState = typeof SupervisorState.Type;
export interface PreparedUpdateAdapter {
  readonly adapterId: PreparedUpdateOffer["adapterId"];
  readonly preflight: (
    offer: PreparedUpdateOffer,
    operation: PreparedUpdateOperation,
  ) => Promise<void>;
  readonly fingerprint: () => Promise<string>;
  readonly ready: () => Promise<{
    readonly environmentId: EnvironmentId;
    readonly fingerprint: string;
  }>;
  // True only when operation-bound durable journals prove no stop, publication or launch was submitted.
  readonly canAbortBeforeStop?: () => Promise<boolean>;
  readonly stop: () => Promise<void>;
  readonly snapshot: (
    offer: PreparedUpdateOffer,
    operation: PreparedUpdateOperation,
  ) => Promise<void>;
  readonly publish: (
    offer: PreparedUpdateOffer,
    operation: PreparedUpdateOperation,
  ) => Promise<void>;
  readonly start: () => Promise<void>;
  readonly rollback: (
    offer: PreparedUpdateOffer,
    operation: PreparedUpdateOperation,
  ) => Promise<void>;
}

/** Adapter side effects must be idempotent: a crash can follow an action before its next checkpoint. */
export async function runPreparedUpdateSupervisor(input: {
  readonly directory: string;
  readonly environmentId: EnvironmentId;
  readonly adapter: PreparedUpdateAdapter;
  readonly platform: string;
  readonly arch: string;
}) {
  const { directory, environmentId, adapter } = input;
  const store = new PreparedUpdateStore(directory, environmentId);
  const unlock = await acquireServiceSelectionLock(`${directory}/supervisor-state.json`);
  try {
    const handoff = decodePreparedUpdateHandoff(await store.read("handoff.json"));
    const { offer, operation } = handoff;
    if (
      offer.environmentId !== environmentId ||
      operation.environmentId !== environmentId ||
      operation.offerId !== offer.offerId ||
      operation.sourceCommit !== offer.sourceCommit ||
      operation.manifestSha256 !== manifestDigest(offer) ||
      offer.adapterId !== adapter.adapterId
    )
      throw new Error("Installation handoff does not match the trusted environment and adapter.");
    const current = await store.reconcile();
    if (
      current?.operationId !== operation.operationId ||
      current.manifestSha256 !== operation.manifestSha256
    )
      throw new Error("Installation handoff has been superseded.");
    if (!["installing", "verifying", "installed", "failed", "rolled-back"].includes(current.phase))
      throw new Error("Installation operation is not handed off.");
    const previousReceipt = await store.read("receipt.json");
    if (previousReceipt !== null) {
      const receipt = decodeReceipt(previousReceipt);
      if (
        receipt.operationId === operation.operationId &&
        receipt.manifestSha256 === operation.manifestSha256 &&
        receipt.environmentId === environmentId &&
        receipt.sourceCommit === offer.sourceCommit &&
        ["installed", "failed", "rolled-back"].includes(receipt.phase)
      ) {
        verifyReceiptBuild(receipt, offer);
        return receipt;
      }
    }
    let state: SupervisorState = {
      operationId: operation.operationId,
      manifestSha256: operation.manifestSha256,
      attempts: 0,
      stage: "preflight",
    };
    const previous = await store.read("supervisor-state.json");
    if (previous !== null) {
      const saved = decodeSupervisorState(previous);
      if (saved.operationId === operation.operationId) {
        if (saved.manifestSha256 !== operation.manifestSha256)
          throw new Error("Supervisor manifest changed.");
        state = saved;
      }
    }
    const checkpoint = async (stage: SupervisorState["stage"]) => {
      state = { ...state, stage };
      await store.write("supervisor-state.json", state);
    };
    const receipt = async (
      phase: PreparedUpdateOperation["phase"],
      observedFingerprint: string,
      message: string | null = null,
    ) => {
      const value = {
        ...operation,
        phase,
        message,
        previousFingerprint: offer.previousFingerprint,
        targetFingerprint: offer.targetFingerprint,
        observedFingerprint,
      };
      await store.write("receipt.json", value);
      return value;
    };
    const verifyReady = async (expected: string) => {
      const observed = await adapter.ready();
      if (
        observed.environmentId !== environmentId ||
        observed.fingerprint !== expected ||
        (await adapter.fingerprint()) !== expected
      )
        throw new Error("The running environment did not verify the expected installed build.");
      return observed.fingerprint;
    };
    state = { ...state, attempts: state.attempts + 1 };
    await store.write("supervisor-state.json", state);
    try {
      if (
        state.stage === "preflight" &&
        operation.handoffExpiresAt !== null &&
        operation.handoffExpiresAt <= DateTime.toEpochMillis(DateTime.nowUnsafe())
      )
        throw new Error("Installation handoff expired before the supervisor claimed cutover.");
      if (state.attempts > 3 || state.stage === "restoring")
        throw new Error("Installer recovery limit reached; restoring the verified previous build.");
      if (offer.platform !== input.platform || offer.arch !== input.arch)
        throw new Error("Prepared artifact targets another platform.");
      if (
        NodeCrypto.createHash("sha256")
          .update(await NodeFSP.readFile(offer.artifactPath))
          .digest("hex") !== offer.artifactSha256
      )
        throw new Error("Prepared artifact checksum changed.");
      await adapter.preflight(offer, operation);
      if (state.stage === "preflight") {
        if ((await adapter.fingerprint()) !== offer.previousFingerprint)
          throw new Error("Installed build changed after preparation.");
        await verifyReady(offer.previousFingerprint);
        await checkpoint("stopping");
      }
      if (state.stage === "stopping") {
        await adapter.stop();
        await adapter.snapshot(offer, operation);
        await checkpoint("publishing");
      }
      if (state.stage === "publishing") {
        const installed = await adapter.fingerprint();
        if (installed === offer.previousFingerprint) await adapter.publish(offer, operation);
        else if (installed !== offer.targetFingerprint)
          throw new Error("Interrupted publication left an unverified build.");
        if ((await adapter.fingerprint()) !== offer.targetFingerprint)
          throw new Error("Published build fingerprint did not match.");
        await checkpoint("starting");
      }
      if (state.stage === "starting") {
        await adapter.start();
        await checkpoint("verifying");
      }
      await receipt("verifying", offer.targetFingerprint);
      const observed = await verifyReady(offer.targetFingerprint);
      await checkpoint("complete");
      return await receipt("installed", observed);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Prepared build installation failed.";
      if (state.stage === "preflight") {
        const observed = await verifyReady(offer.previousFingerprint);
        return await receipt("failed", observed, message);
      }
      if (state.stage === "stopping" && (await adapter.canAbortBeforeStop?.()) === true) {
        const observed = await verifyReady(offer.previousFingerprint);
        return await receipt("failed", observed, message);
      }
      await checkpoint("restoring");
      let recoveryStage: NonNullable<SupervisorState["recoveryFailure"]> = "stop";
      try {
        await adapter.stop();
        recoveryStage = "rollback";
        await adapter.rollback(offer, operation);
        recoveryStage = "start";
        await adapter.start();
        recoveryStage = "ready";
        const observed = await verifyReady(offer.previousFingerprint);
        recoveryStage = "recording";
        await checkpoint("complete");
        return await receipt("rolled-back", observed, message);
      } catch (recoveryError) {
        state = { ...state, stage: "restoring", recoveryFailure: recoveryStage };
        await store.write("supervisor-state.json", state);
        throw recoveryError;
      }
    }
  } finally {
    unlock();
  }
}
