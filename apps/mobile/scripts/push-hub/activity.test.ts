import { expect, it } from "vite-plus/test";
import {
  EnvironmentId,
  RunId,
  ThreadId,
  RuntimeRequestId,
  type OrchestrationV2ThreadShell,
} from "@t3tools/contracts";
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
  expect(aggregateActivity(environments).personalSummary).toBe("1 working · 1 done");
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
    personalSummary: "6 working · 1 needs you",
  });
  expect(aggregateActivity(environments).activities).toHaveLength(4);
  expect(aggregateActivity(environments).activities[0]?.status).toBe("Needs input");
  environments.delete(EnvironmentId.make("two"));
  expect(aggregateActivity(environments).activities).toHaveLength(0);
});

it("lists only threads the thread list shows, so helpers never linger as unread", () => {
  const at = DateTime.makeUnsafe("2026-12-05T12:00:00Z");
  const one = EnvironmentId.make("one");
  const two = EnvironmentId.make("two");
  const parent = makeRawThreadShell({ id: ThreadId.make("parent"), title: "Parent" });
  const done = (id: string, extra: Partial<OrchestrationV2ThreadShell>) =>
    makeRawThreadShell({
      id: ThreadId.make(id),
      title: id,
      status: "completed",
      latestRunId: RunId.make(`${id}-run`),
      latestRunCompletedAt: at,
      lastVisitedAt: null,
      ...extra,
    });
  const subagent = done("subagent", {
    lineage: {
      rootThreadId: parent.id,
      parentThreadId: parent.id,
      relationshipToParent: "subagent",
    },
  });
  const sideChat = done("side-chat", {
    lineage: {
      rootThreadId: parent.id,
      parentThreadId: parent.id,
      relationshipToParent: null,
      sideChat: true,
    },
  });
  const delegated = done("delegated", {
    delegatedFrom: { environmentId: one, threadId: parent.id, title: "Parent" },
  });
  const orphaned = done("orphaned", {
    delegatedFrom: { environmentId: one, threadId: ThreadId.make("gone"), title: "Gone" },
  });
  const environments = new Map([
    [one, new Map([[parent.id, parent]])],
    [
      two,
      new Map(
        [subagent, sideChat, delegated, orphaned].map((thread) => [thread.id, thread] as const),
      ),
    ],
  ]);
  expect(aggregateActivity(environments).activities.map((row) => row.threadTitle)).toEqual([
    "orphaned",
  ]);
  environments.set(one, new Map([[parent.id, { ...parent, archivedAt: at }]]));
  expect(aggregateActivity(environments).activities.map((row) => row.threadTitle)).toEqual([
    "delegated",
    "orphaned",
  ]);
});

it("sends changes at once at high priority, renews quietly and sends a single end", () => {
  const idle = aggregateActivity(new Map());
  const first = activityDelivery(undefined, idle, 10_000)!;
  expect(first).toMatchObject({ event: "update", urgent: true });
  expect(activityDelivery(first, idle, 20_000)).toBeNull();
  expect(activityDelivery(first, idle, 70_000)).toMatchObject({ event: "update", urgent: false });
  const changed = { ...idle, personalSummary: "changed" };
  expect(activityDelivery(first, changed, 10_999)).toBeNull();
  expect(activityDelivery(first, changed, 11_000)).toMatchObject({ event: "update", urgent: true });
  const ended = activityDelivery(first, idle, 15_000, true)!;
  expect(ended.event).toBe("end");
  expect(activityDelivery(ended, idle, 1_000_000, true)).toBeNull();
  expect(activityDelivery(ended, changed, 1_000_000, true)).toBeNull();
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
  registerActivity(state, "phone", { startToken: "c".repeat(64) });
  registerActivity(state, "phone", { token: "d".repeat(64) });
  expect(state.activityStarts).toEqual([{ deviceId: "phone", token: "c".repeat(64) }]);
  registerActivity(state, "phone", { startToken: null });
  expect(state.activityStarts).toEqual([]);
  expect(state.activities).toEqual([{ deviceId: "phone", token: "d".repeat(64) }]);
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
    expect(activityDelivery(undefined, aggregateActivity(new Map()), 1000, true)?.event).toBe(
      "end",
    );
    registerActivity(restored, "phone", { token: null });
    expect(restored.activities).toEqual([]);
    expect(restored.devices).toEqual(old.devices);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

it("keeps rows through a short disconnect and ends once nothing is left to show", () => {
  const one = EnvironmentId.make("one");
  const two = EnvironmentId.make("two");
  const lifecycle = new ActivityLifecycle([one, two], 0);
  expect(lifecycle.current(1_000_000).end).toBe(false);
  const running = makeRawThreadShell({ status: "running", latestRunId: RunId.make("run") });
  lifecycle.observe(one, new Map([[running.id, running]]));
  // Startup waits briefly for every environment, then proceeds without the missing one.
  expect(lifecycle.current(29_999).deliver).toBe(false);
  expect(lifecycle.current(30_000)).toMatchObject({ deliver: true, end: false });
  lifecycle.observe(two, new Map([[running.id, running]]));
  expect(lifecycle.current(40_000).state.activeCount).toBe(2);
  // A short disconnect keeps the last rows; a long one drops them from the aggregate.
  lifecycle.disconnect(two, 50_000);
  expect(lifecycle.current(169_999).state.activeCount).toBe(2);
  expect(lifecycle.current(170_000)).toMatchObject({ deliver: true, state: { activeCount: 1 } });
  lifecycle.observe(one, new Map());
  // A brief gap, such as a compaction between turns, keeps the card instead of restarting it.
  expect(lifecycle.current(200_000)).toMatchObject({ deliver: true, end: false });
  lifecycle.observe(two, new Map([[running.id, running]]));
  expect(lifecycle.current(205_000)).toMatchObject({ end: false, state: { activeCount: 1 } });
  lifecycle.observe(two, new Map());
  expect(lifecycle.current(210_000).end).toBe(false);
  expect(lifecycle.current(224_999).end).toBe(false);
  expect(lifecycle.current(225_000).end).toBe(true);
});

it("starts a card by push with the attributes iOS needs", () => {
  const state = aggregateActivity(new Map());
  expect(activityPayload(state, "start", 15_000).aps).toMatchObject({
    event: "start",
    "attributes-type": "LiveActivityAttributes",
    attributes: {},
    alert: { title: "T3" },
  });
  expect(activityPayload(state, "update", 15_000).aps).not.toHaveProperty("attributes-type");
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
