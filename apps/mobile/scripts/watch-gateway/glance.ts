import type { ServerProvider } from "@t3tools/contracts";
import { sidebarUsageRings, type SidebarUsageTrack } from "@t3tools/client-runtime/sidebar-usage";

type GlanceRow = {
  environmentId: string;
  threadId: string;
  title: string;
  project: string;
  status: string;
  shelf: string;
  unread: boolean;
  startedAt: string | null;
};

// Claude's 5h window and Codex's weekly window are the ones that pace a working day; another
// window only shows when that one is missing.
function ring(track: SidebarUsageTrack | undefined, preferred: string) {
  if (!track) return null;
  const known = track.windows.filter((w) => w.percent !== null);
  const window =
    known.find((w) => w.label === preferred) ?? known.sort((a, b) => a.percent! - b.percent!)[0];
  return {
    name: track.name,
    account: track.account,
    window: window?.label ?? null,
    remaining: window?.percent ?? null,
    resetsAt: window?.resetsAt ?? null,
    checkedAt: track.checkedAt ?? null,
  };
}

/** What the wide complication shows: personal usage and the chats that want attention. */
export function glance(
  rows: readonly GlanceRow[],
  providers: readonly ServerProvider[],
  lastUsed: ReadonlyMap<string, number>,
) {
  const active = rows.filter((r) => r.shelf === "active");
  const pick = (r: GlanceRow) => ({
    environmentId: r.environmentId,
    threadId: r.threadId,
    title: r.title,
    project: r.project,
    status: r.status,
    startedAt: r.startedAt,
  });
  const attention = active.filter((r) =>
    ["approval", "input", "request", "failed", "limited"].includes(r.status),
  );
  const ready = active.filter((r) => r.status === "ready" && r.unread);
  const working = active
    .filter((r) => r.status === "working")
    .sort((a, b) => Date.parse(a.startedAt ?? "") - Date.parse(b.startedAt ?? ""));
  const { personal } = sidebarUsageRings(providers, undefined, lastUsed);
  return {
    claude: ring(
      personal.find((t) => t.name === "Claude"),
      "5h",
    ),
    codex: ring(
      personal.find((t) => t.name === "Codex"),
      "Weekly",
    ),
    attention: { count: attention.length, top: attention.slice(0, 3).map(pick) },
    ready: { count: ready.length, top: ready.slice(0, 3).map(pick) },
    working: { count: working.length, top: working.slice(0, 3).map(pick) },
  };
}
