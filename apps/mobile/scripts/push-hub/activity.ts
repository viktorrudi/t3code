import type { EnvironmentId, OrchestrationV2ThreadShell } from "@t3tools/contracts";
import { projectThreadAwarenessV2, subagentAwaitsUser } from "@t3tools/shared/agentAwareness";
import * as DateTime from "effect/DateTime";
import type { AgentActivityProps, AgentActivityRowProps } from "../../src/widgets/AgentActivity";

export interface ActivityToken {
  readonly deviceId: string;
  readonly token: string;
}
export function aggregateActivity(
  environments: ReadonlyMap<EnvironmentId, ReadonlyMap<string, OrchestrationV2ThreadShell>>,
): AgentActivityProps {
  const rows: AgentActivityRowProps[] = [];
  let running = 0;
  let needsYou = 0;
  for (const [environmentId, threads] of environments) {
    const children = new Map<string, OrchestrationV2ThreadShell>();
    for (const child of threads.values()) {
      if (child.deletedAt || child.archivedAt || !subagentAwaitsUser(child)) continue;
      const previous = children.get(child.lineage.rootThreadId);
      if (!previous || DateTime.isGreaterThan(child.updatedAt, previous.updatedAt))
        children.set(child.lineage.rootThreadId, child);
    }
    for (const thread of threads.values()) {
      if (thread.deletedAt || thread.archivedAt) continue;
      const child = children.get(thread.id);
      const state = projectThreadAwarenessV2({
        environmentId,
        project: { title: "" },
        thread,
        ...(child?.pendingRuntimeRequest
          ? {
              pendingSubagentRequest: {
                requestId: child.pendingRuntimeRequest.id,
                updatedAt: child.updatedAt,
                waitsForInput: child.pendingRuntimeRequest.kind === "user_input",
              },
            }
          : {}),
      });
      if (!state) continue;
      const phase = state.phase;
      if (phase === "running" || phase === "starting") running++;
      else if (phase === "waiting_for_approval" || phase === "waiting_for_input") needsYou++;
      else if (
        phase !== "completed" ||
        !thread.latestRunCompletedAt ||
        (thread.lastVisitedAt &&
          DateTime.isLessThanOrEqualTo(thread.latestRunCompletedAt, thread.lastVisitedAt))
      )
        continue;
      rows.push({
        ...state,
        threadTitle: Array.from(
          new Intl.Segmenter().segment(state.threadTitle),
          (part) => part.segment,
        )
          .slice(0, 60)
          .join(""),
        projectTitle: "",
        modelTitle: "",
        status:
          phase === "waiting_for_approval"
            ? "Approval"
            : phase === "waiting_for_input"
              ? "Question"
              : phase === "starting"
                ? "Setting up"
                : phase === "running"
                  ? "Working"
                  : "Done",
      });
    }
  }
  const rank = (row: AgentActivityRowProps) =>
    row.phase.startsWith("waiting_") ? 0 : row.phase === "completed" ? 2 : 1;
  rows.sort(
    (a, b) =>
      rank(a) - rank(b) ||
      b.updatedAt.localeCompare(a.updatedAt) ||
      a.environmentId.localeCompare(b.environmentId) ||
      a.threadId.localeCompare(b.threadId),
  );
  return {
    personalFork: true,
    urlScheme: "t3code-personal",
    title: "Agent activity",
    subtitle: "",
    activeCount: running + needsYou,
    personalSummary: `${running} ${running === 1 ? "agent" : "agents"} running, ${needsYou} need you`,
    updatedAt: "",
    activities: rows.slice(0, 4),
  };
}

export function activityDelivery(
  previous: { key: string; at: number } | undefined,
  state: AgentActivityProps,
  now: number,
  end = false,
) {
  const key = end ? "end" : JSON.stringify(state);
  // An ended activity is gone on the phone; repeating the end only wastes APNs budget.
  if (previous?.key === key && (end || now - previous.at < 60_000)) return null;
  if (previous && now - previous.at < 5000) return null;
  return { key, at: now, event: end ? ("end" as const) : ("update" as const) };
}
export function activityPayload(state: AgentActivityProps, event: "update" | "end", now: number) {
  const timestamp = Math.floor(now / 1000);
  const bounded = { ...state, activities: [...state.activities] };
  while (
    Buffer.byteLength(
      JSON.stringify({
        aps: {
          timestamp,
          event,
          "content-state": { name: "AgentActivity", props: JSON.stringify(bounded) },
          "stale-date": timestamp + 120,
          "dismissal-date": timestamp,
        },
      }),
    ) > 4096 &&
    bounded.activities.length > 0
  )
    bounded.activities.pop();
  return {
    aps: {
      timestamp,
      event,
      "content-state": { name: "AgentActivity", props: JSON.stringify(bounded) },
      "stale-date": timestamp + 120,
      ...(event === "end" ? { "dismissal-date": timestamp } : {}),
    },
  };
}

// A short disconnect (e.g. a host update) keeps its last rows; a longer one stops counting.
const DISCONNECT_GRACE_MS = 120_000;
const STARTUP_GRACE_MS = 30_000;
const IDLE_END_MS = 300_000;

export class ActivityLifecycle {
  readonly shells = new Map<EnvironmentId, ReadonlyMap<string, OrchestrationV2ThreadShell>>();
  private readonly disconnectedAt = new Map<EnvironmentId, number>();
  private idleSince: number | undefined;
  constructor(
    private readonly environments: ReadonlyArray<EnvironmentId>,
    private readonly startedAt: number,
  ) {}
  observe(id: EnvironmentId, threads: ReadonlyMap<string, OrchestrationV2ThreadShell>) {
    this.shells.set(id, threads);
    this.disconnectedAt.delete(id);
  }
  disconnect(id: EnvironmentId, now: number) {
    if (!this.disconnectedAt.has(id)) this.disconnectedAt.set(id, now);
  }
  current(now: number) {
    const visible = new Map(
      [...this.shells].filter(([id]) => {
        const since = this.disconnectedAt.get(id);
        return since === undefined || now - since < DISCONNECT_GRACE_MS;
      }),
    );
    const state = aggregateActivity(visible);
    const ready =
      now - this.startedAt >= STARTUP_GRACE_MS ||
      this.environments.every((id) => this.shells.has(id));
    // Never end on zero observations, e.g. a hub started without network.
    if (state.activeCount > 0 || this.shells.size === 0) this.idleSince = undefined;
    else this.idleSince ??= now;
    return {
      state,
      deliver: ready,
      end: this.idleSince !== undefined && now - this.idleSince >= IDLE_END_MS,
    };
  }
}

export function invalidActivityToken(result: { status: number; reason?: string }) {
  return (
    result.status === 410 ||
    (result.status === 400 &&
      (result.reason === "BadDeviceToken" || result.reason === "DeviceTokenNotForTopic"))
  );
}

export function activityBackoff(
  previous: { failures: number; until: number } | undefined,
  result: { status: number; reason?: string },
  now: number,
) {
  if (result.status !== 403 && result.reason !== "TopicDisallowed") return undefined;
  const failures = (previous?.failures ?? 0) + 1;
  return { failures, until: now + Math.min(3_600_000, 30_000 * 2 ** Math.min(failures - 1, 7)) };
}
