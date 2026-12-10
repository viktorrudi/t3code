import type { HostResourcesSnapshot } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

import {
  orderSidebarEnvironments,
  sidebarBattery,
  sidebarHostMetrics,
  sidebarMachineStatus,
} from "./environmentStatus.ts";

it("uses receipt time for freshness across machines and marks retained failed data stale", () => {
  const snapshot: HostResourcesSnapshot = {
    sampledAt: 900_000,
    cpuUtilization: 0,
    cpuCount: 8,
    totalMemoryBytes: 1_000,
    availableMemoryBytes: 250,
  };
  const input = { snapshot, receivedAt: 1_000, now: 11_000, failed: false };
  expect(sidebarHostMetrics(input)).toMatchObject({
    ageSeconds: 10,
    stale: false,
    cpuPercent: 0,
    memoryUsedBytes: 750,
    memoryPercent: 75,
  });
  expect(sidebarHostMetrics({ ...input, now: 31_000 }).stale).toBe(true);
  expect(sidebarHostMetrics({ ...input, failed: true }).stale).toBe(true);
  expect(sidebarHostMetrics({ ...input, now: 0 }).ageSeconds).toBe(0);
});

it("preserves unavailable metrics rather than inventing zero percentages", () => {
  const missing = { snapshot: null, receivedAt: 0, now: 10_000, failed: true };
  expect(sidebarHostMetrics(missing)).toMatchObject({
    stale: false,
    cpuPercent: null,
    memoryPercent: null,
  });
  for (const [cpuUtilization, totalMemoryBytes, availableMemoryBytes] of [
    [null, 0, 0],
    [Number.NaN, 100, 101],
    [2, 100, -1],
    [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, 0],
  ] as const) {
    expect(
      sidebarHostMetrics({
        ...missing,
        snapshot: {
          sampledAt: 0,
          cpuCount: 0,
          cpuUtilization,
          totalMemoryBytes,
          availableMemoryBytes,
        },
      }),
    ).toMatchObject({ cpuPercent: null, memoryUsedBytes: null, memoryPercent: null });
  }
});

it("distinguishes zero work and disk from unavailable legacy fields", () => {
  const legacy: HostResourcesSnapshot = {
    sampledAt: 0,
    cpuUtilization: null,
    cpuCount: 0,
    totalMemoryBytes: 1,
    availableMemoryBytes: 1,
  };
  const input = { snapshot: legacy, receivedAt: 0, now: 0, failed: false };
  expect(sidebarHostMetrics(input)).toMatchObject({
    workingAgentCount: null,
    diskAvailableBytes: null,
    detailsAvailability: "legacy",
  });
  expect(sidebarHostMetrics({ ...input, failed: true }).detailsAvailability).toBe("unavailable");
  expect(sidebarHostMetrics({ ...input, snapshot: null }).detailsAvailability).toBe("unavailable");
  expect(
    sidebarHostMetrics({
      ...input,
      snapshot: { ...legacy, workingAgentCount: null, disk: null },
    }).detailsAvailability,
  ).toBe("unavailable");
  expect(
    sidebarHostMetrics({
      ...input,
      snapshot: { ...legacy, workingAgentCount: 0 },
    }),
  ).toMatchObject({ workingAgentCount: 0, diskAvailableBytes: null, detailsAvailability: null });
  expect(
    sidebarHostMetrics({
      ...input,
      snapshot: {
        ...legacy,
        workingAgentCount: 0,
        disk: { scope: "t3-data-filesystem", availableBytes: 0 },
      },
    }),
  ).toMatchObject({ workingAgentCount: 0, diskAvailableBytes: 0 });
});

it("shows battery only for a known laptop below full charge", () => {
  const snapshot: HostResourcesSnapshot = {
    sampledAt: 0,
    cpuUtilization: null,
    cpuCount: 0,
    totalMemoryBytes: 0,
    availableMemoryBytes: 0,
    battery: { percent: 87, charging: true },
  };
  expect(sidebarBattery(snapshot, "laptop")).toEqual({ percent: 87, charging: true });
  expect(sidebarBattery(snapshot, "desktop")).toBeNull();
  expect(sidebarBattery(snapshot, undefined)).toBeNull();
  expect(sidebarBattery({ ...snapshot, battery: null }, "laptop")).toBeNull();
  expect(
    sidebarBattery({ ...snapshot, battery: { percent: 100, charging: false } }, "laptop"),
  ).toBeNull();
  expect(
    sidebarBattery({ ...snapshot, battery: { percent: 0, charging: null } }, "laptop"),
  ).toEqual({ percent: 0, charging: null });
});

it("puts this computer first, then connected peers, retaining peer order without mutating the catalog", () => {
  const environments = [
    { environmentId: "offline", connection: { phase: "offline" } },
    { environmentId: "first-peer", connection: { phase: "connected" } },
    { environmentId: "local", connection: { phase: "offline" } },
    { environmentId: "second-peer", connection: { phase: "connected" } },
  ];
  expect(
    orderSidebarEnvironments(environments, "local").map((entry) => entry.environmentId),
  ).toEqual(["local", "first-peer", "second-peer", "offline"]);
  expect(orderSidebarEnvironments(environments, null).map((entry) => entry.environmentId)).toEqual([
    "first-peer",
    "second-peer",
    "offline",
    "local",
  ]);
  expect(environments[0]?.environmentId).toBe("offline");
});

it("prioritizes warnings over updates and current identity without trusting stale or offline updates", () => {
  const snapshot: HostResourcesSnapshot = {
    sampledAt: 1000,
    cpuUtilization: 0,
    cpuCount: 1,
    totalMemoryBytes: 1,
    availableMemoryBytes: 1,
    softwareUpdates: { checkedAt: 900, availableCount: 5, rebootRequired: false },
  };
  const input = { connected: true, warning: false, current: true, snapshot };
  expect(sidebarMachineStatus(input)).toMatchObject({ dot: "update", updateStatus: "available" });
  expect(sidebarMachineStatus({ ...input, warning: true }).dot).toBe("warning");
  expect(sidebarMachineStatus({ ...input, connected: false })).toMatchObject({
    dot: "current",
    updateStatus: null,
  });
  expect(
    sidebarMachineStatus({
      ...input,
      snapshot: { ...snapshot, sampledAt: 12 * 60 * 60 * 1000 + 900 },
    }),
  ).toMatchObject({ dot: "current", updateStatus: null });
  expect(
    sidebarMachineStatus({
      ...input,
      snapshot: {
        ...snapshot,
        softwareUpdates: { checkedAt: 900, availableCount: 0, rebootRequired: false },
      },
    }).dot,
  ).toBe("current");
  expect(
    sidebarMachineStatus({
      ...input,
      snapshot: {
        ...snapshot,
        softwareUpdates: { checkedAt: 900, availableCount: 0, rebootRequired: true },
      },
    }).dot,
  ).toBe("warning");
  expect(
    sidebarMachineStatus({
      ...input,
      current: false,
      snapshot: { ...snapshot, softwareUpdates: null },
    }).dot,
  ).toBeNull();
  expect(
    sidebarMachineStatus({
      ...input,
      snapshot: {
        ...snapshot,
        softwareUpdates: { checkedAt: 900, availableCount: null, rebootRequired: false },
      },
    }).dot,
  ).toBe("warning");
});
