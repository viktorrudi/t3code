import {
  isListedThreadLineage,
  type EnvironmentId,
  type OrchestrationV2ThreadShell,
} from "@t3tools/contracts";
import { projectThreadAwarenessV2, subagentAwaitsUser } from "@t3tools/shared/agentAwareness";
import * as DateTime from "effect/DateTime";
import type { AgentActivityProps, AgentActivityRowProps } from "../../src/widgets/AgentActivity";

export interface ActivityToken {
  readonly deviceId: string;
  readonly token: string;
}
type Environments = ReadonlyMap<EnvironmentId, ReadonlyMap<string, OrchestrationV2ThreadShell>>;

// Matches the thread list: subagents, side chats and tasks delegated from an open thread
// live under their parent, so only the parent can appear.
function listed(thread: OrchestrationV2ThreadShell, environments: Environments) {
  if (!isListedThreadLineage(thread.lineage)) return false;
  const from = thread.delegatedFrom;
  if (!from) return true;
  const parent = environments.get(from.environmentId)?.get(from.threadId);
  return !parent || parent.archivedAt !== null || parent.deletedAt !== null;
}

export function aggregateActivity(environments: Environments): AgentActivityProps {
  const rows: AgentActivityRowProps[] = [];
  let running = 0;
  let needsYou = 0;
  let done = 0;
  for (const [environmentId, threads] of environments) {
    const children = new Map<string, OrchestrationV2ThreadShell>();
    for (const child of threads.values()) {
      if (child.deletedAt || child.archivedAt || !subagentAwaitsUser(child)) continue;
      const previous = children.get(child.lineage.rootThreadId);
      if (!previous || DateTime.isGreaterThan(child.updatedAt, previous.updatedAt))
        children.set(child.lineage.rootThreadId, child);
    }
    for (const thread of threads.values()) {
      if (thread.deletedAt || thread.archivedAt || !listed(thread, environments)) continue;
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
        phase === "completed" &&
        thread.latestRunCompletedAt &&
        // A visit from any client marks the thread read on the environment that owns it.
        !(
          thread.lastVisitedAt &&
          DateTime.isLessThanOrEqualTo(thread.latestRunCompletedAt, thread.lastVisitedAt)
        )
      )
        done++;
      else continue;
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
            ? "Needs approval"
            : phase === "waiting_for_input"
              ? "Needs input"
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
  const summary = [
    running > 0 ? `${running} working` : null,
    needsYou > 0 ? `${needsYou} ${needsYou === 1 ? "needs" : "need"} you` : null,
    done > 0 ? `${done} done` : null,
  ];
  return {
    personalFork: true,
    urlScheme: "t3code-personal",
    title: "Agent activity",
    subtitle: "",
    activeCount: running + needsYou,
    personalSummary: summary.filter(Boolean).join(" · "),
    updatedAt: "",
    // Row times change on every event; leaving them out keeps unchanged cards from re-sending.
    activities: rows.slice(0, 4).map((row) => ({ ...row, updatedAt: "" })),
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
  if (previous && now - previous.at < 1000) return null;
  // Visible changes go out immediately; the minute refresh only renews the stale date.
  const urgent = previous?.key !== key;
  return { key, at: now, urgent, event: end ? ("end" as const) : ("update" as const) };
}
export function activityPayload(
  state: AgentActivityProps,
  event: "start" | "update" | "end",
  now: number,
) {
  const timestamp = Math.floor(now / 1000);
  const aps = (activities: AgentActivityProps["activities"]) => ({
    timestamp,
    event,
    "content-state": {
      name: "AgentActivity",
      props: JSON.stringify({ ...state, activities }),
    },
    "stale-date": timestamp + 120,
    ...(event === "end" ? { "dismissal-date": timestamp } : {}),
    // A push-started activity needs its attribute type and an alert to appear.
    ...(event === "start"
      ? {
          "attributes-type": "LiveActivityAttributes",
          attributes: {},
          alert: { title: "T3", body: state.personalSummary ?? "" },
        }
      : {}),
  });
  const bounded = [...state.activities];
  while (Buffer.byteLength(JSON.stringify({ aps: aps(bounded) })) > 4096 && bounded.length > 0)
    bounded.pop();
  return { aps: aps(bounded) };
}

// A short disconnect (e.g. a host update) keeps its last rows; a longer one stops counting.
const DISCONNECT_GRACE_MS = 120_000;
const STARTUP_GRACE_MS = 30_000;
// Restarting a card needs push-to-start, which alerts; ride out gaps between turns instead.
const END_GRACE_MS = 15_000;

export class ActivityLifecycle {
  readonly shells = new Map<EnvironmentId, ReadonlyMap<string, OrchestrationV2ThreadShell>>();
  private readonly disconnectedAt = new Map<EnvironmentId, number>();
  private emptySince: number | undefined;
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
    // The card shows only while it has rows. Never end on zero observations, e.g. a hub
    // started without network.
    const empty = state.activities.length === 0 && this.shells.size > 0;
    this.emptySince = empty ? (this.emptySince ?? now) : undefined;
    return {
      state,
      deliver: ready,
      end: this.emptySince !== undefined && now - this.emptySince >= END_GRACE_MS,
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
