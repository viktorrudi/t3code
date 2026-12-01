import * as DateTime from "effect/DateTime";
// @effect-diagnostics nodeBuiltinImport:off -- Tests the supervisor filesystem protocol in disposable directories.
import { afterEach, expect, it } from "@effect/vitest";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { EnvironmentId, type PreparedUpdateOffer } from "@t3tools/contracts";
import { manifestDigest, PreparedUpdateStore } from "./store.ts";

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories
      .splice(0)
      .map((directory) => NodeFSP.rm(directory, { recursive: true, force: true })),
  );
});
async function fixture() {
  const directory = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-prepared-update-"));
  directories.push(directory);
  const environmentId = EnvironmentId.make("fixture-environment");
  const store = new PreparedUpdateStore(directory, environmentId);
  const offer: PreparedUpdateOffer = {
    offerId: "fixture-build",
    environmentId,
    sourceCommit: "a".repeat(40),
    upstreamCommit: "b".repeat(40),
    upstreamTag: "v0.1.11",
    adapterId: "source-macos",
    platform: "darwin",
    arch: "arm64",
    artifactPath: "/fixture/build",
    artifactSha256: "c".repeat(64),
    previousFingerprint: "previous",
    targetFingerprint: "candidate",
    verification: "fixture-checks-passed",
  };
  await store.write("offer.json", offer);
  await store.write("adapter.json", {
    protocol: 1,
    expiresAt: DateTime.toEpochMillis(DateTime.nowUnsafe()) + 20_000,
    environmentId,
    adapterId: offer.adapterId,
  });
  return { store, offer, environmentId, directory };
}

it("binds requests to the immutable build, deduplicates clicks and survives process replacement", async () => {
  const { store, offer, environmentId, directory } = await fixture();
  const digest = manifestDigest(offer);
  const first = await store.request(offer.offerId, digest);
  expect(await store.request(offer.offerId, digest)).toEqual(first);
  const resumed = new PreparedUpdateStore(directory, environmentId);
  expect(await resumed.operation()).toEqual(first);
  await store.write("offer.json", { ...offer, sourceCommit: "d".repeat(40) });
  await expect(store.request(offer.offerId, digest)).rejects.toThrow("changed");
  await expect(store.handoff()).rejects.toThrow("eligible");
});

it("cancels only the requested operation before handoff and rejects a stale cancel after requeue", async () => {
  const { store, offer } = await fixture();
  const first = await store.request(offer.offerId, manifestDigest(offer));
  await store.cancel(first.operationId);
  const second = await store.request(offer.offerId, manifestDigest(offer));
  expect(second.operationId).not.toBe(first.operationId);
  await expect(store.cancel(first.operationId)).rejects.toThrow("changed");
  await store.handoff();
  expect(await store.read("handoff.json")).toMatchObject({
    operation: { operationId: second.operationId },
    offer,
  });
  await store.write("supervisor-state.json", {
    operationId: second.operationId,
    stage: "stopping",
  });
  await expect(store.cancel(second.operationId)).rejects.toThrow("cutover");
});

it("requires a registered adapter and independently matched installed or rollback fingerprints", async () => {
  const { store, offer } = await fixture();
  await store.write("adapter.json", {
    protocol: 1,
    expiresAt: DateTime.toEpochMillis(DateTime.nowUnsafe()) + 20_000,
    environmentId: "another",
    adapterId: offer.adapterId,
  });
  await expect(store.request(offer.offerId, manifestDigest(offer))).rejects.toThrow("installer");
  await store.write("adapter.json", {
    protocol: 1,
    expiresAt: DateTime.toEpochMillis(DateTime.nowUnsafe()) + 20_000,
    environmentId: offer.environmentId,
    adapterId: offer.adapterId,
  });
  const operation = await store.request(offer.offerId, manifestDigest(offer));
  await store.handoff();
  const receipt = {
    ...operation,
    phase: "installed",
    previousFingerprint: "previous",
    targetFingerprint: "candidate",
    observedFingerprint: "previous",
  };
  await store.write("receipt.json", { ...receipt, operationId: "stale" });
  expect((await store.reconcile())?.phase).toBe("installing");
  await store.write("receipt.json", receipt);
  await expect(store.reconcile()).rejects.toThrow("target build");
  await store.write("receipt.json", {
    ...receipt,
    phase: "failed",
    observedFingerprint: "candidate",
  });
  await expect(store.reconcile()).rejects.toThrow("previous build");
  await store.write("receipt.json", { ...receipt, phase: "rolled-back" });
  expect((await store.reconcile())?.phase).toBe("rolled-back");
});

it("recreates a handoff after a crash between the durable operation and handoff writes", async () => {
  const { store, offer, environmentId, directory } = await fixture();
  const operation = await store.request(offer.offerId, manifestDigest(offer));
  await store.write("operation.json", { ...operation, phase: "installing" });
  const resumed = new PreparedUpdateStore(directory, environmentId);
  await resumed.write("handoff.json", {
    protocol: 1,
    operation: { ...operation, operationId: "previous-operation" },
    offer,
  });
  expect(await resumed.handoffMatches((await resumed.operation())!)).toBe(false);
  const handoff = await resumed.handoff();
  expect(await resumed.handoffMatches(handoff)).toBe(true);
  expect(handoff.operationId).toBe(operation.operationId);
  expect(await resumed.read("handoff.json")).toMatchObject({ operation: handoff, offer });
});

it("expires an unclaimed handoff and safely releases cancellation before destructive cutover", async () => {
  const { store, offer } = await fixture();
  const first = await store.request(offer.offerId, manifestDigest(offer));
  await store.handoff(0, 100);
  expect((await store.expireHandoff(99))?.phase).toBe("installing");
  expect((await store.expireHandoff(100))?.phase).toBe("failed");
  const second = await store.request(offer.offerId, manifestDigest(offer));
  await store.handoff(0, 100);
  await store.cancel(second.operationId);
  expect((await store.operation())?.phase).toBe("cancelled");
  expect(second.operationId).not.toBe(first.operationId);
});

it("recovers a dead helper before cutover but keeps admission fenced after a destructive checkpoint", async () => {
  const { store, offer } = await fixture();
  const operation = await store.request(offer.offerId, manifestDigest(offer));
  await store.handoff(0, 100);
  await store.write("supervisor-state.json", {
    operationId: operation.operationId,
    stage: "preflight",
  });
  expect((await store.expireHandoff(100))?.phase).toBe("failed");
  const retry = await store.request(offer.offerId, manifestDigest(offer));
  await store.handoff(0, 100);
  await store.write("supervisor-state.json", { operationId: retry.operationId, stage: "stopping" });
  expect((await store.expireHandoff(100))?.phase).toBe("installing");
  expect((await store.operation())?.message).toContain("recovery");
  await expect(store.cancel(retry.operationId)).rejects.toThrow("cutover");
  const verifying = { ...(await store.operation())!, phase: "verifying", message: null };
  await store.write("operation.json", verifying);
  await store.write("receipt.json", {
    ...verifying,
    previousFingerprint: offer.previousFingerprint,
    targetFingerprint: offer.targetFingerprint,
    observedFingerprint: offer.targetFingerprint,
  });
  expect((await store.expireHandoff(100))?.phase).toBe("verifying");
  expect((await store.reconcile())?.message).toContain("recovery");
  await expect(store.cancel(retry.operationId)).rejects.toThrow("no longer safe");
});

it("tracks TestFlight stages separately without changing the immutable host installation identity", async () => {
  const { store, offer } = await fixture();
  const digest = manifestDigest(offer);
  const mobile = {
    hostSourceCommit: offer.sourceCommit,
    sourceCommit: "d".repeat(40),
    stage: "upload-accepted",
    version: "2.3.0",
    buildNumber: "19",
    receiptPath: "/fixture/testflight.json",
  };
  await store.write("mobile-release.json", mobile);
  expect((await store.mobileRelease(offer))?.stage).toBe("upload-accepted");
  await store.write("mobile-release.json", { ...mobile, stage: "testflight-available" });
  expect((await store.mobileRelease(offer))?.stage).toBe("testflight-available");
  expect(manifestDigest((await store.offer())!)).toBe(digest);
  expect(await store.mobileRelease({ ...offer, sourceCommit: "e".repeat(40) })).toBeNull();
});

it("accepts only live, bounded installer heartbeats for this environment", async () => {
  const { store, offer } = await fixture();
  for (const [expiresAt, ready] of [
    [undefined, false],
    [999, false],
    [1000, false],
    [1001, true],
    [31000, true],
    [31001, false],
    [Infinity, false],
  ] as const) {
    await store.write("adapter.json", {
      protocol: 1,
      adapterId: offer.adapterId,
      environmentId: offer.environmentId,
      expiresAt,
    });
    expect(await store.adapterReady(offer, 1000)).toBe(ready);
  }
});
