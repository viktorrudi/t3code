import {
  collectLimitAccounts,
  paceRemainingPercent,
  remainingPercent,
  type LimitPresentations,
} from "@t3tools/shared/usageLimits";

// The iPhone Usage screen's order, names and dark-mode bar colors.
const providers: Record<string, { name: string; color: string }> = {
  codex: { name: "Codex", color: "#e6e6e6" },
  claudeAgent: { name: "Claude", color: "#d97757" },
  grok: { name: "Grok", color: "#a1a1aa" },
  cursor: { name: "Cursor", color: "#8b8b8b" },
  opencode: { name: "OpenCode", color: "#5b9bbd" },
  antigravity: { name: "Antigravity", color: "#8c7bd1" },
  pi: { name: "Pi", color: "#4d9f8a" },
  muse: { name: "Muse Code", color: "#0866ff" },
};
const order = Object.keys(providers);
const kindOrder = { session: 0, weekly: 1, monthly: 2, other: 3 } as const;

// "Codex mejkyss" and "♻️ Claude [Sensoneo]" read as "mejkyss" and "Sensoneo" under the provider.
function accountName(name: string | null) {
  return (name ?? "")
    .replace(/^[^\p{L}\p{N}]*(codex|chatgpt|claude|cursor)\b[\s\-·:]*/iu, "")
    .replace(/^\[(.*)\]$/, "$1")
    .trim();
}
function plan(value: string | undefined) {
  const short = (value ?? "")
    .replace(/^(chatgpt|claude|cursor)\s+/i, "")
    .replace(/\s+subscription$/i, "");
  return /^account$/i.test(short) ? "" : short;
}

/** Every account's limits, one bar per window, as the Watch usage page shows them. */
export function usageAccounts(presentations: LimitPresentations, now: number) {
  return collectLimitAccounts(presentations)
    .filter((a) => a.limits.windows.length > 0)
    .toSorted(
      (a, b) =>
        (order.indexOf(a.driver) + 1 || 99) - (order.indexOf(b.driver) + 1 || 99) ||
        (a.displayName ?? "").localeCompare(b.displayName ?? ""),
    )
    .map((a) => ({
      key: a.key,
      driver: a.driver,
      name: providers[a.driver]?.name ?? a.driver,
      // Emails stay off the wrist, as the iPhone hides them until tapped.
      account: [a.displayName?.includes("@") ? null : accountName(a.displayName), plan(a.plan)]
        .filter(Boolean)
        .join(" · "),
      color: providers[a.driver]?.color ?? "#8b8b8b",
      checkedAt: a.limits.checkedAt,
      windows: a.limits.windows
        .filter((w) => Number.isFinite(w.usedPercent))
        .toSorted((x, y) => kindOrder[x.kind] - kindOrder[y.kind])
        .map((w) => ({
          label: w.kind === "session" && w.label === "Session" ? "5h" : w.label,
          remaining: remainingPercent(w),
          pace: paceRemainingPercent(w, now),
          resetsAt: w.resetsAt ?? null,
        })),
    }))
    .filter((a) => a.windows.length > 0);
}
