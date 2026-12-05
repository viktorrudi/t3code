import { expect, it } from "vite-plus/test";
import { EnvironmentId, RunId, ThreadId, RuntimeRequestId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { makeRawThreadShell } from "../../src/test-fixtures";
import {
  ActivityLifecycle,
  activityBackoff,
  invalidActivityToken,
  aggregateActivity,
  activityDelivery,
  activityPayload,
} from "./activity";
import { registerActivity, invalidateActivity } from "./api";
import type { HubState } from "./store";

it("aggregates environments, prioritizes needs input, bounds rows and keeps only unread completions", () => {
  const at = DateTime.makeUnsafe("2026-12-05T12:00:00Z");
  const done = makeRawThreadShell({
    status: "completed",
    latestRunId: RunId.make("run"),
    latestRunCompletedAt: at,
    lastVisitedAt: null,
  });
  const running = makeRawThreadShell({
    id: done.id,
    title: "a".repeat(59) + "👩🏽‍💻after",
    status: "running",
    latestRunId: RunId.make("working"),
  });
  const environments = new Map([
    [EnvironmentId.make("one"), new Map([[done.id, done]])],
    [EnvironmentId.make("two"), new Map([[running.id, running]])],
  ]);
  expect(aggregateActivity(environments).activities.map((row) => row.status)).toEqual([
    "Working",
    "Done",
  ]);
  expect(aggregateActivity(environments).activities[0]?.threadTitle).toBe("a".repeat(59) + "👩🏽‍💻");
  expect(aggregateActivity(environments).personalSummary).toBe("1 agent running, 0 need you");
  expect(activityDelivery(undefined, aggregateActivity(environments), 10_000)?.event).toBe(
    "update",
  );
  environments.set(EnvironmentId.make("one"), new Map([[done.id, { ...done, lastVisitedAt: at }]]));
  expect(aggregateActivity(environments).activities).toHaveLength(1);
  const waiting = makeRawThreadShell({
    id: ThreadId.make("waiting"),
    status: "running",
    latestRunId: RunId.make("ask-run"),
    pendingRuntimeRequest: { id: RuntimeRequestId.make("ask"), kind: "user_input", createdAt: at },
  });
  const many = new Map(
    Array.from({ length: 6 }, (_, index) => {
      const thread = { ...running, id: ThreadId.make(`running-${index}`) };
      return [thread.id, thread] as const;
    }),
  );
  many.set(waiting.id, waiting);
  environments.set(EnvironmentId.make("two"), many);
  expect(aggregateActivity(environments)).toMatchObject({
    personalSummary: "6 agents running, 1 need you",
  });
  expect(aggregateActivity(environments).activities).toHaveLength(4);
  expect(aggregateActivity(environments).activities[0]?.status).toBe("Question");
  environments.delete(EnvironmentId.make("two"));
  expect(aggregateActivity(environments).activities).toHaveLength(0);
});

it("coalesces updates, skips unchanged state and ends idle activities with Expo's content state", () => {
  const idle = aggregateActivity(new Map());
  const first = activityDelivery(undefined, idle, 10_000)!;
  expect(first.event).toBe("end");
  expect(activityDelivery(first, idle, 20_000)).toBeNull();
  expect(activityDelivery(first, idle, 70_000)?.event).toBe("end");
  const changed = { ...idle, personalSummary: "changed" };
  expect(activityDelivery(first, changed, 14_999)).toBeNull();
  expect(activityDelivery(first, changed, 15_000)?.event).toBe("end");
  expect(activityPayload(idle, "end", 15_000).aps).toMatchObject({
    timestamp: 15,
    event: "end",
    "content-state": { name: "AgentActivity", props: JSON.stringify(idle) },
  });
});

it("rotates and invalidates activity tokens without deleting alert registrations", () => {
  const state: HubState = {
    devices: [{ id: "phone", token: "alert", preview: true, credentialHash: "hash" }],
    pending: [],
    observed: {},
    delivered: {},
    seeded: {},
  };
  registerActivity(state, "phone", { token: "a".repeat(64) });
  registerActivity(state, "phone", { token: "b".repeat(64) });
  expect(state.activities).toEqual([{ deviceId: "phone", token: "b".repeat(64) }]);
  invalidateActivity(state, "a".repeat(64));
  expect(state.activities).toHaveLength(1);
  invalidateActivity(state, "b".repeat(64));
  expect(state.activities).toHaveLength(0);
  expect(state.devices).toHaveLength(1);
});

it("reads old hub state without activity tokens and persists registrations across restarts", async () => {
  const fs = await import("node:fs/promises");
  const os = await import("node:os");
  const path = await import("node:path");
  const { readHubState, writePrivateJson } = await import("./store");
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "t3-activity-"));
  try {
    const file = path.join(directory, "state.json");
    const old = {
      devices: [{ id: "phone", token: "alert", preview: true, credentialHash: "hash" }],
      pending: [],
      observed: {},
      delivered: {},
      seeded: {},
    };
    await writePrivateJson(file, old);
    const state = await readHubState(file);
    expect(state.devices).toEqual(old.devices);
    expect(state.activities).toBeUndefined();
    registerActivity(state, "phone", { token: "a".repeat(64) });
    await writePrivateJson(file, state);
    const restored = await readHubState(file);
    expect(restored.activities).toEqual(state.activities);
    expect(activityDelivery(undefined, aggregateActivity(new Map()), 1000)?.event).toBe("end");
    registerActivity(restored, "phone", { token: null });
    expect(restored.activities).toEqual([]);
    expect(restored.devices).toEqual(old.devices);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

it("retains shells across disconnects and never ends with an environment down at startup", () => {
  const one = EnvironmentId.make("one");
  const two = EnvironmentId.make("two");
  const lifecycle = new ActivityLifecycle([one, two]);
  lifecycle.observe(one, new Map());
  expect(lifecycle.current(1_000_000).deliver).toBe(false);
  const running = makeRawThreadShell({ status: "running", latestRunId: RunId.make("run") });
  lifecycle.observe(two, new Map([[running.id, running]]));
  expect(lifecycle.current(1_000_000).deliver).toBe(true);
  lifecycle.disconnect(two);
  expect(lifecycle.current(2_000_000)).toMatchObject({ deliver: false, state: { activeCount: 1 } });
  lifecycle.observe(two, new Map());
  expect(lifecycle.current(3_000_000).deliver).toBe(false);
  expect(lifecycle.current(3_299_999).deliver).toBe(false);
  expect(lifecycle.current(3_300_000).deliver).toBe(true);
});

it("bounds Unicode payloads and distinguishes permanent tokens from configuration failures", () => {
  const idle = aggregateActivity(new Map());
  const row = { threadTitle: "👩🏽‍💻".repeat(5000) } as never;
  expect(
    Buffer.byteLength(
      JSON.stringify(
        activityPayload({ ...idle, activities: [row, row, row, row] }, "update", 1000),
      ),
    ),
  ).toBeLessThanOrEqual(4096);
  expect(invalidActivityToken({ status: 400, reason: "DeviceTokenNotForTopic" })).toBe(true);
  expect(invalidActivityToken({ status: 410 })).toBe(true);
  expect(invalidActivityToken({ status: 200 })).toBe(false);
  expect(invalidActivityToken({ status: 403 })).toBe(false);
  const first = activityBackoff(undefined, { status: 403 }, 0)!;
  expect(first.until).toBe(30_000);
  expect(activityBackoff(first, { status: 400, reason: "TopicDisallowed" }, 30_000)?.until).toBe(
    90_000,
  );
  expect(activityBackoff(first, { status: 200 }, 30_000)).toBeUndefined();
});
