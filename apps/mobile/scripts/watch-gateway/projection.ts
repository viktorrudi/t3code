import {
  EnvironmentId,
  isListedThreadLineage,
  type OrchestrationV2ThreadShell,
  type OrchestrationProjectShell,
} from "@t3tools/contracts";
import { pendingSubagentRequestsByThread } from "@t3tools/client-runtime/state/subagent-requests";
import { presentThreadShell } from "@t3tools/client-runtime/state/models";
import { resolveThreadListV2RowStatus } from "@t3tools/client-runtime/state/thread-list-status";
import { canSnooze, effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import { sortActiveThreadsByOrderKey } from "@t3tools/client-runtime/state/thread-sort";
import { allowsProject, credentialHash, type WatchGrant } from "./policy.ts";

export function projectRows(
  environmentId: string,
  environment: string,
  projects: readonly OrchestrationProjectShell[],
  threads: readonly OrchestrationV2ThreadShell[],
  live: boolean,
  asOf: string,
  grant: WatchGrant,
) {
  const now = live ? new Date().toISOString() : asOf;
  const pending = pendingSubagentRequestsByThread(threads);
  const scoped = threads.map((t) => {
    const request = pending.get(t.id);
    return presentThreadShell(
      EnvironmentId.make(environmentId),
      t,
      request === "user_only_input" ? "user_input" : (request ?? null),
    );
  });
  const priority = {
    approval: 0,
    input: 1,
    request: 2,
    failed: 3,
    limited: 4,
    working: 5,
    waiting: 6,
    ready: 7,
  };
  return sortActiveThreadsByOrderKey(scoped)
    .filter(
      (t) => !t.deletedAt && !t.archivedAt && allowsProject(grant, environmentId, t.projectId),
    )
    .map((t) => {
      const project = projects.find((p) => p.id === t.projectId);
      const status = resolveThreadListV2RowStatus(t);
      const snoozed = effectiveSnoozed(t, { now });
      const parent = !isListedThreadLineage(t.lineage)
        ? t.lineage.parentThreadId && {
            environmentId,
            threadId: String(t.lineage.parentThreadId),
            kind: t.lineage.sideChat ? "side chat" : "subagent",
          }
        : t.delegatedFrom && {
            environmentId: String(t.delegatedFrom.environmentId),
            threadId: String(t.delegatedFrom.threadId),
            kind: "delegated",
          };
      return {
        id: `${environmentId}:${t.id}`,
        environmentId,
        threadId: t.id,
        environment,
        projectId: t.projectId,
        project: project?.title ?? "Project",
        title: t.title,
        status,
        phase: t.runtime?.status ?? "ready",
        model: String(t.modelSelection.model),
        modelId: `${environmentId}:${t.modelSelection.instanceId}:${t.modelSelection.model}`,
        shelf: snoozed ? "snoozed" : t.settledOverride === "settled" ? "settled" : "active",
        wake: t.snoozedUntil,
        asOf,
        live,
        canWrite: grant.operate && live,
        canSnooze: grant.operate && live && canSnooze(t, { now }),
        priority: priority[status],
        unread: status === "ready" && hasUnseenCompletion(t),
        startedAt:
          status === "working"
            ? (t.runtime?.activityStartedAt ?? t.latestRun?.startedAt ?? null)
            : null,
        parent: parent || null,
      };
    })
    .sort((a, b) => a.priority - b.priority);
}
// The desktop sidebar's unread dot: a finished run the user has not opened since. Chats started on
// the Watch have never been opened, so a recent finish counts there too.
export function hasUnseenCompletion(
  t: {
    latestRun: { status: string; completedAt: string | null } | null;
    lastVisitedAt?: string | null;
  },
  now = Date.now(),
) {
  const run = t.latestRun;
  if (!run?.completedAt || run.status === "interrupted" || run.status === "cancelled") return false;
  if (!t.lastVisitedAt) return now - Date.parse(run.completedAt) < 86_400_000;
  const visited = Date.parse(t.lastVisitedAt);
  return Number.isNaN(visited) || Date.parse(run.completedAt) > visited;
}
export function revision(value: unknown) {
  return credentialHash(JSON.stringify(value)).slice(0, 24);
}
type Row = ReturnType<typeof projectRows>[number];
// As in the iPhone list, subagents, side chats and delegated tasks sit under a parent the Watch can
// list. A child whose parent is missing keeps its own row so its work stays reachable. Subagents
// never have a row of their own.
export function nestChildren(rows: readonly Row[]) {
  const ids = new Set(rows.map((r) => r.id));
  const nested = (r: Row) =>
    !!r.parent && ids.has(`${r.parent.environmentId}:${r.parent.threadId}`);
  const children = new Map<string, Row[]>();
  for (const r of rows.filter(nested)) {
    const key = `${r.parent!.environmentId}:${r.parent!.threadId}`;
    children.set(key, [...(children.get(key) ?? []), r]);
  }
  return rows
    .filter((r) => !nested(r) && (!r.parent || r.parent.kind === "delegated"))
    .map((r) => ({
      ...r,
      children: (children.get(r.id) ?? []).map((c) => ({
        id: c.id,
        environmentId: c.environmentId,
        threadId: c.threadId,
        environment: c.environment,
        title: c.title,
        status: c.status,
        kind: c.parent!.kind,
        shelf: c.shelf,
      })),
    }));
}

/** Subagents and side chats below this chat, at any depth, that wait on an answer. */
export function waitingDescendants(rows: readonly Row[], root: Pick<Row, "id">) {
  const below = new Set([root.id]);
  const found: Row[] = [];
  for (let grew = true; grew;) {
    grew = false;
    for (const r of rows)
      if (
        r.parent &&
        !below.has(r.id) &&
        below.has(`${r.parent.environmentId}:${r.parent.threadId}`)
      ) {
        below.add(r.id);
        grew = true;
        if (r.status === "approval" || r.status === "input") found.push(r);
      }
  }
  return found;
}
