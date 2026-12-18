import { expect, it } from "@effect/vitest";
import { deliveryEvidence, compareReleases } from "./deliveryEvidence.ts";

it("carries expectations forward while checking each immutable artifact independently", () => {
  const at = Date.parse("2026-12-02T12:00:00Z");
  const status = {
    projects: {
      DRSI: {
        envs: {
          DEV: { release: "48", releaseSha: "new" },
          QA: { release: "47.1", releaseSha: "old" },
        },
      },
    },
  };
  const cache = {
    verify: {
      "DRSI:47.1:new": { at, tickets: { "DRSI-1": { verdict: "ok", covered: 1, onMain: 1 } } },
      "DRSI:47.1:old": { at, tickets: { "DRSI-1": { verdict: "missing", covered: 0, onMain: 1 } } },
    },
  };
  const targets = { DRSI: { "47.1": "UAT", "48": "QA", "47": "none" } };
  const sections = deliveryEvidence("DRSI-1", "47.1", status, cache, targets, {}, at);
  expect(sections.map((row) => row.release)).toEqual(["48", "47.1"]);
  expect(sections[0]?.environments.QA?.state).toBe("other");
  expect(sections[1]?.environments.QA?.revision).toBe("old");
  expect(sections[1]?.environments.DEV?.occupantRelease).toBe("48");
  expect(sections[0]?.mirror.state).toBe("unknown");
  expect(compareReleases("47.10", "47.9")).toBeGreaterThan(0);
  expect(deliveryEvidence("GRE-1", null, {}, {}, {})).toEqual([]);
});

it("distinguishes no matched commits, real gaps, stale evidence and malformed neighbors", () => {
  const now = 1_000_000;
  const status = {
    projects: {
      DRSI: { envs: { QA: { release: "48", releaseSha: "artifact" }, BAD: { invalid: true } } },
    },
  };
  const targets = { DRSI: { "48": "QA" } };
  const cache = (verdict: string, onMain: number, at = now) => ({
    verify: {
      "DRSI:48:artifact": {
        at,
        tickets: { "DRSI-1": { verdict, covered: 0, onMain }, broken: false },
      },
    },
  });
  expect(
    deliveryEvidence("DRSI-1", "48", status, cache("pending", 0), targets, {}, now)[0]?.environments
      .QA?.state,
  ).toBe("pending");
  expect(
    deliveryEvidence("DRSI-1", "48", status, cache("missing", 2), targets, {}, now)[0]?.environments
      .QA?.state,
  ).toBe("missing");
  expect(
    deliveryEvidence("DRSI-1", "48", status, cache("missing", 2, 0), targets, {}, now, false)[0]
      ?.environments.QA?.state,
  ).toBe("stale");
  expect(deliveryEvidence("DRSI-1", "48", {}, {}, {}, {}, now)[0]?.environments.QA?.state).toBe(
    "unknown",
  );
  // The daemon suffixes keys with a ticket-records stamp; the newest proof for the artifact wins.
  const ticket = (verdict: string, covered: number) => ({
    "DRSI-1": { verdict, covered, onMain: 1 },
  });
  const stamped = {
    verify: {
      "DRSI:48:artifact:100": { at: now - 10, tickets: ticket("missing", 0) },
      "DRSI:48:artifact:200": { at: now, tickets: ticket("ok", 1) },
      "DRSI:48:artifactx:300": { at: now + 10, tickets: ticket("missing", 0) },
    },
  };
  expect(
    deliveryEvidence("DRSI-1", "48", status, stamped, targets, {}, now)[0]?.environments.QA?.state,
  ).toBe("verified");
});

it("retains stale occupants and independently reports tip gaps, later coverage and release activity", () => {
  const now = 1000;
  const cache = {
    verify: {
      "RET:062:artifact": {
        at: now,
        tickets: { "RET-1": { verdict: "missing", covered: 1, onMain: 2 } },
      },
    },
    retReleaseSha: { mirror: "artifact" },
  };
  const status = {
    projects: {
      RET: {
        stale: { since: "2026-12-02", reason: "network" },
        envs: { UAT: { release: "062", releaseSha: "artifact" } },
        inFlight: { PROD: { release: "062", state: "approval" } },
      },
    },
  };
  const targets = { RET: { "062": "UAT", "063": "PROD" } };
  const tips = {
    "refs/remotes/origin/release/returo-uat-062": "artifact",
    "refs/remotes/returo-frontend/returo-deploy/release-returo-uat-062": "mirror",
  };
  const stale = deliveryEvidence("RET-1", "062", status, cache, targets, tips, now)[1]!;
  expect(stale.sourceStale).toBe(true);
  expect(stale.environments.UAT?.occupantRelease).toBe("062");
  expect(stale.source.state).toBe("stale");
  const healthy = {
    projects: {
      RET: {
        envs: { UAT: { release: "062", releaseSha: "artifact" } },
        inFlight: { PROD: { release: "062", state: "approval" } },
      },
    },
  };
  const section = deliveryEvidence("RET-1", "062", healthy, cache, targets, tips, now)[1]!;
  expect(section.source.state).toBe("partial");
  expect(section.mirror.state).toBe("partial");
  expect(section.activity).toEqual([{ env: "PROD", state: "approval", covered: false }]);
});
