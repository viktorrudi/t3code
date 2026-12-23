import { describe, expect, it } from "vite-plus/test";
import { selectMemoryHost, syncProblem, repairPrompt } from "./memorySync.ts";

const now = Date.parse("2026-12-21T11:00:00Z");
const healthy = {
  machine: "Laptop",
  available: true,
  invalid: [],
  contentRevision: "same",
  sync: {
    revision: "abc",
    committedAt: "2026-12-21T10:12:00Z",
    hubExchangedAt: "2026-12-21T10:59:00Z",
    pendingChanges: 0,
    ahead: 0,
    blocked: null,
  },
};
describe("shared memory sync", () => {
  it("retains a writable inbox across reconnects and fails over when its host is blocked", () => {
    const current = { writable: true, failed: false, status: healthy };
    const reconnected = { ...current };
    const viewer = { ...current, writable: false };
    const failed = { ...current, failed: true };
    const blocked = {
      ...current,
      status: { ...healthy, sync: { ...healthy.sync, blocked: "repair" } },
    };
    expect(selectMemoryHost([reconnected, current], current)).toBe(current);
    expect(selectMemoryHost([viewer, current], viewer)).toBe(current);
    expect(selectMemoryHost([failed, blocked, viewer], blocked)).toBe(viewer);
    expect(selectMemoryHost([failed, blocked])).toBe(blocked);
    expect(selectMemoryHost([failed])).toBeUndefined();
  });

  it("ignores normal propagation, local history differences and short retries", () => {
    const sync = { ...healthy.sync, revision: "other" };
    expect(syncProblem({ ...healthy, sync }, now, healthy)).toBeNull();
    expect(
      syncProblem({ ...healthy, sync: { ...sync, pendingChanges: 1, ahead: 2 } }, now),
    ).toBeNull();
    expect(
      syncProblem({ ...healthy, sync: { ...sync, stalledSince: "2026-12-21T10:57:00Z" } }, now),
    ).toBeNull();
    const unused = { ...healthy, available: false, unconfigured: true, sync: null };
    expect(syncProblem(unused, now, healthy)).toBeNull();
    expect(syncProblem(unused, now)).toBe("unavailable");
    expect(syncProblem({ ...unused, unconfigured: false }, now, healthy)).toBe("unavailable");
    const peer = { ...healthy, contentRevision: "different" };
    expect(syncProblem({ ...peer, sync: { ...sync, pendingChanges: 1 } }, now, healthy)).toBe(
      "propagating",
    );
    expect(
      syncProblem(
        { ...peer, sync: { ...sync, committedAt: "2026-12-21T10:58:00Z" } },
        now,
        healthy,
      ),
    ).toBe("propagating");
    expect(syncProblem(peer, now, healthy)).toBe("different");
  });
  it("reports blocks and persistent failures without copying private diagnostics", () => {
    const old = "2026-12-21T09:30:00Z";
    const sync = { ...healthy.sync, blocked: "secret file" };
    const blocked = { ...healthy, sync, invalid: [{ path: "private", problem: "sensitive" }] };
    expect(syncProblem(blocked, now)).toBe("blocked");
    expect(syncProblem({ ...healthy, sync: null }, now)).toBe("unverified");
    expect(syncProblem({ ...healthy, sync: { ...healthy.sync, hubExchangedAt: old } }, now)).toBe(
      "stalled",
    );
    expect(syncProblem({ ...healthy, sync: { ...healthy.sync, stalledSince: old } }, now)).toBe(
      "stalled",
    );
    const prompt = repairPrompt("Laptop", "blocked", blocked, healthy);
    expect(prompt).not.toMatch(/secret file|sensitive/);
    expect(prompt).toContain(healthy.sync.revision);
    expect(prompt).toContain(healthy.sync.hubExchangedAt);
  });
});
