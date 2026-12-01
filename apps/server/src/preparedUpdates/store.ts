// @effect-diagnostics nodeBuiltinImport:off -- The supervisor shares these fsynced files across app restarts.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import {
  PreparedMobileRelease,
  PreparedUpdateOffer,
  PreparedUpdateOperation,
  PreparedUpdateReceipt,
  type EnvironmentId,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import * as DateTime from "effect/DateTime";
import {
  acquireServiceSelectionLock,
  ServiceSelectionLockBusyError,
} from "../cloud/serviceSelectionLock.ts";

const encodeOffer = Schema.encodeSync(PreparedUpdateOffer);
const decodeMobileRelease = Schema.decodeUnknownSync(PreparedMobileRelease);
const decodeOffer = Schema.decodeUnknownSync(PreparedUpdateOffer);
const decodeOperation = Schema.decodeUnknownSync(PreparedUpdateOperation);
const decodeReceipt = Schema.decodeUnknownSync(PreparedUpdateReceipt);
const receiptOperation = Schema.decodeSync(PreparedUpdateOperation);
export const decodePreparedUpdateHandoff = Schema.decodeUnknownSync(
  Schema.Struct({
    protocol: Schema.Literal(1),
    operation: PreparedUpdateOperation,
    offer: PreparedUpdateOffer,
  }),
);
export const manifestDigest = (offer: PreparedUpdateOffer) =>
  NodeCrypto.createHash("sha256")
    .update(JSON.stringify(encodeOffer(offer)))
    .digest("hex");
export const terminalOperation = (operation: PreparedUpdateOperation) =>
  ["installed", "cancelled", "failed", "rolled-back"].includes(operation.phase);

export const verifyReceiptBuild = (
  receipt: typeof PreparedUpdateReceipt.Type,
  offer: PreparedUpdateOffer,
) => {
  if (
    receipt.environmentId !== offer.environmentId ||
    receipt.offerId !== offer.offerId ||
    receipt.sourceCommit !== offer.sourceCommit ||
    receipt.manifestSha256 !== manifestDigest(offer) ||
    receipt.previousFingerprint !== offer.previousFingerprint ||
    receipt.targetFingerprint !== offer.targetFingerprint
  )
    throw new Error("Installer receipt does not match the prepared build.");
  if (receipt.phase === "installed" && receipt.observedFingerprint !== offer.targetFingerprint)
    throw new Error("Installer did not verify the target build.");
  if (
    (receipt.phase === "rolled-back" || receipt.phase === "failed") &&
    receipt.observedFingerprint !== offer.previousFingerprint
  )
    throw new Error("Installer did not verify the previous build.");
  if (!["installing", "verifying", "installed", "failed", "rolled-back"].includes(receipt.phase))
    throw new Error("Invalid installer receipt phase.");
};

export class PreparedUpdateStore {
  readonly directory: string;
  readonly environmentId: EnvironmentId;
  constructor(directory: string, environmentId: EnvironmentId) {
    this.directory = directory;
    this.environmentId = environmentId;
  }

  async read(name: string): Promise<unknown | null> {
    try {
      return JSON.parse(await NodeFSP.readFile(NodePath.join(this.directory, name), "utf8"));
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
      throw error;
    }
  }

  async write(name: string, value: unknown) {
    await NodeFSP.mkdir(this.directory, { recursive: true, mode: 0o700 });
    const temporary = NodePath.join(this.directory, `${name}.${NodeCrypto.randomUUID()}.tmp`);
    const handle = await NodeFSP.open(temporary, "wx", 0o600);
    try {
      await handle.writeFile(JSON.stringify(value) + "\n");
      await handle.sync();
    } finally {
      await handle.close();
    }
    await NodeFSP.rename(temporary, NodePath.join(this.directory, name));
    const directory = await NodeFSP.open(this.directory, "r");
    try {
      await directory.sync();
    } finally {
      await directory.close();
    }
  }

  async offer() {
    const raw = await this.read("offer.json");
    if (raw === null) return null;
    const offer = decodeOffer(raw);
    if (offer.environmentId !== this.environmentId)
      throw new Error("Prepared build belongs to another environment.");
    return offer;
  }

  async operation() {
    const raw = await this.read("operation.json");
    if (raw === null) return null;
    const operation = decodeOperation(raw);
    if (operation.environmentId !== this.environmentId)
      throw new Error("Update operation belongs to another environment.");
    return operation;
  }

  async adapterReady(
    offer: PreparedUpdateOffer,
    now = DateTime.toEpochMillis(DateTime.nowUnsafe()),
  ) {
    const raw = await this.read("adapter.json");
    if (typeof raw !== "object" || raw === null) return false;
    return (
      "adapterId" in raw &&
      raw.adapterId === offer.adapterId &&
      "environmentId" in raw &&
      raw.environmentId === this.environmentId &&
      "protocol" in raw &&
      raw.protocol === 1 &&
      "expiresAt" in raw &&
      typeof raw.expiresAt === "number" &&
      Number.isFinite(raw.expiresAt) &&
      raw.expiresAt > now &&
      raw.expiresAt <= now + 30_000
    );
  }

  async mobileRelease(offer: PreparedUpdateOffer | null) {
    const raw = await this.read("mobile-release.json");
    if (raw === null || offer === null) return null;
    const release = decodeMobileRelease(raw);
    return release.hostSourceCommit === offer.sourceCommit ? release : null;
  }

  async request(offerId: string, digest: string) {
    const offer = await this.offer();
    if (offer === null || offer.offerId !== offerId || manifestDigest(offer) !== digest)
      throw new Error("The prepared build changed. Refresh before installing.");
    if (!(await this.adapterReady(offer)))
      throw new Error("No compatible platform installer is registered.");
    const current = await this.operation();
    if (current && !terminalOperation(current)) {
      if (current.offerId === offerId && current.manifestSha256 === digest) return current;
      throw new Error("Another prepared update is already pending.");
    }
    if (current?.phase === "installed" && current.manifestSha256 === digest) return current;
    const operation: PreparedUpdateOperation = {
      operationId: NodeCrypto.randomUUID(),
      offerId,
      manifestSha256: digest,
      environmentId: this.environmentId,
      sourceCommit: offer.sourceCommit,
      phase: "waiting-for-idle",
      requestedAt: DateTime.formatIso(DateTime.nowUnsafe()),
      handoffExpiresAt: null,
      message: null,
    };
    await this.write("operation.json", operation);
    return operation;
  }

  async handoffMatches(operation: PreparedUpdateOperation) {
    const raw = await this.read("handoff.json");
    if (raw === null) return false;
    const handoff = decodePreparedUpdateHandoff(raw);
    return (
      handoff.operation.operationId === operation.operationId &&
      handoff.operation.environmentId === operation.environmentId &&
      handoff.operation.manifestSha256 === operation.manifestSha256 &&
      handoff.operation.sourceCommit === operation.sourceCommit &&
      handoff.operation.offerId === operation.offerId &&
      manifestDigest(handoff.offer) === operation.manifestSha256
    );
  }

  async canCancel() {
    const operation = await this.operation();
    if (!operation) return false;
    if (operation.phase === "waiting-for-idle") return true;
    if (operation.phase !== "installing") return false;
    const state = await this.read("supervisor-state.json");
    return (
      state === null ||
      (typeof state === "object" &&
        state !== null &&
        "operationId" in state &&
        state.operationId !== operation.operationId)
    );
  }

  async cancel(operationId: string) {
    const unlock = await acquireServiceSelectionLock(
      NodePath.join(this.directory, "supervisor-state.json"),
      { waitMs: 0 },
    );
    try {
      const operation = await this.operation();
      if (!operation || operation.operationId !== operationId)
        throw new Error("Update operation changed.");
      if (operation.phase === "cancelled") return operation;
      if (operation.phase !== "waiting-for-idle" && operation.phase !== "installing")
        throw new Error("Installation already handed off; cancellation is no longer safe.");
      const state = await this.read("supervisor-state.json");
      if (
        operation.phase === "installing" &&
        state !== null &&
        typeof state === "object" &&
        "operationId" in state &&
        state.operationId === operationId &&
        "stage" in state &&
        state.stage !== "preflight"
      )
        throw new Error(
          "Installer cutover has started; recovery must finish before admission resumes.",
        );
      const cancelled = { ...operation, phase: "cancelled" as const, handoffExpiresAt: null };
      await this.write("operation.json", cancelled);
      return cancelled;
    } finally {
      unlock();
    }
  }

  async expireHandoff(now: number) {
    const operation = await this.operation();
    if (
      !operation ||
      (operation.phase !== "installing" && operation.phase !== "verifying") ||
      operation.handoffExpiresAt === null ||
      operation.handoffExpiresAt > now
    )
      return operation;
    let unlock: () => void;
    try {
      unlock = await acquireServiceSelectionLock(
        NodePath.join(this.directory, "supervisor-state.json"),
        { waitMs: 0 },
      );
    } catch (error) {
      if (error instanceof ServiceSelectionLockBusyError) return operation;
      throw error;
    }
    try {
      const current = await this.operation();
      if (
        !current ||
        current.operationId !== operation.operationId ||
        (current.phase !== "installing" && current.phase !== "verifying")
      )
        return current;
      const state = await this.read("supervisor-state.json");
      const destructive =
        state !== null &&
        typeof state === "object" &&
        "operationId" in state &&
        state.operationId === operation.operationId &&
        "stage" in state &&
        state.stage !== "preflight";
      if (destructive || current.phase === "verifying") {
        const held = {
          ...current,
          message:
            state !== null && typeof state === "object" && "recoveryFailure" in state
              ? "Installer recovery failed. Recovery is required before work can resume."
              : "Installer recovery is required before work can resume.",
        };
        if (held.message !== current.message) await this.write("operation.json", held);
        return held;
      }
      const failed = {
        ...current,
        phase: "failed" as const,
        handoffExpiresAt: null,
        message:
          "Platform installer did not acknowledge the handoff. Retry after restoring the installer.",
      };
      await this.write("operation.json", failed);
      return failed;
    } finally {
      unlock();
    }
  }

  async reconcile() {
    const operation = await this.operation();
    const raw = await this.read("receipt.json");
    if (!operation || raw === null || terminalOperation(operation)) return operation;
    const receipt = decodeReceipt(raw);
    if (
      receipt.operationId !== operation.operationId ||
      receipt.offerId !== operation.offerId ||
      receipt.manifestSha256 !== operation.manifestSha256 ||
      receipt.environmentId !== this.environmentId ||
      receipt.sourceCommit !== operation.sourceCommit
    )
      return operation;
    const offer = await this.offer();
    if (offer === null) throw new Error("Installer receipt does not match the prepared build.");
    verifyReceiptBuild(receipt, offer);
    const next = {
      ...receiptOperation(receipt),
      message: receipt.message ?? (receipt.phase === operation.phase ? operation.message : null),
    };
    if (JSON.stringify(next) !== JSON.stringify(operation))
      await this.write("operation.json", next);
    return next;
  }

  async handoff(now = DateTime.toEpochMillis(DateTime.nowUnsafe()), leaseMs = 120_000) {
    const operation = await this.operation();
    const offer = await this.offer();
    if (
      !operation ||
      (operation.phase !== "waiting-for-idle" && operation.phase !== "installing") ||
      !offer ||
      operation.manifestSha256 !== manifestDigest(offer) ||
      !(await this.adapterReady(offer))
    )
      throw new Error("Prepared update is no longer eligible for handoff.");
    const next = {
      ...operation,
      phase: "installing" as const,
      handoffExpiresAt: operation.handoffExpiresAt ?? now + leaseMs,
    };
    await this.write("operation.json", next);
    await this.write("handoff.json", { protocol: 1, operation: next, offer });
    return next;
  }
}
