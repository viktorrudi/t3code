import { msg, mFallback } from "gt-i18n";
import type { MFunctionType } from "gt-i18n/types";
import * as DateTime from "effect/DateTime";
import {
  isListedThreadLineage,
  type OrchestrationV2ThreadShell,
  type ServerProvider,
} from "@t3tools/contracts";
import { CURSOR_USAGE_WINDOWS, remainingPercent } from "@t3tools/shared/usageLimits";
import { formatDuration } from "@t3tools/shared/usageLimitsCopy";

function codexAccountLabel(provider: ServerProvider) {
  return (provider.displayName ?? "").replace(/^\s*(codex|chatgpt)\b[\s\-·:]*/i, "").trim() || null;
}

function accountTrack(
  provider: ServerProvider,
  name: "Codex" | "Claude" | "Cursor",
  m: MFunctionType,
) {
  const reported = provider.usageLimits?.windows ?? [];
  const selected =
    name === "Cursor"
      ? CURSOR_USAGE_WINDOWS.filter((window) => window.id !== "totalPercentUsed").map((window) => ({
          label: m(msg("{window} · Monthly", { window: window.label })),
          window: reported.find((reported) => reported.id === window.id),
        }))
      : (name === "Codex" ? (["weekly"] as const) : (["session", "weekly"] as const)).map(
          (kind) => ({
            label: kind === "session" ? "5h" : m(msg("Weekly")),
            window: reported.find((window) => window.kind === kind),
          }),
        );
  const windows = selected.map(({ label, window }) => {
    const percent =
      provider.auth.status === "authenticated" &&
      !provider.usageLimits?.unavailable &&
      window &&
      Number.isFinite(window.usedPercent)
        ? remainingPercent(window)
        : null;
    return {
      label,
      percent,
      status:
        percent !== null
          ? m(msg("{percent}% left", { percent }))
          : provider.auth.status === "unauthenticated"
            ? m(msg("Signed out"))
            : m(msg("Unavailable")),
      resetsAt: percent !== null ? window?.resetsAt : undefined,
    };
  });
  // Several Codex accounts are separate instances, so the ring names the one it shows.
  const account = name === "Codex" ? codexAccountLabel(provider) : null;
  return {
    instanceId: provider.instanceId,
    accountKey: `${provider.driver}:${provider.auth.email?.trim().toLowerCase() || provider.instanceId}`,
    name,
    account,
    windows,
    checkedAt: provider.usageLimits?.checkedAt,
  };
}

type UsedThread = Pick<
  OrchestrationV2ThreadShell,
  | "lineage"
  | "delegatedFrom"
  | "archivedAt"
  | "modelSelection"
  | "createdAt"
  | "latestUserAuthoredMessageAt"
>;
/** When the user last sent a message to each provider instance, from chats they started. */
export function providerInstancesLastUsed(threads: Iterable<UsedThread>) {
  const used = new Map<string, number>();
  for (const thread of threads) {
    if (thread.archivedAt || thread.delegatedFrom || !isListedThreadLineage(thread.lineage))
      continue;
    const at = DateTime.toEpochMillis(thread.latestUserAuthoredMessageAt ?? thread.createdAt);
    const instanceId = String(thread.modelSelection.instanceId);
    if (at > (used.get(instanceId) ?? -Infinity)) used.set(instanceId, at);
  }
  return used;
}

/** Keeps the previous map while nothing changed, so ring views skip re-rendering. */
export function lastUsedMemo() {
  let previous = new Map<string, number>();
  return (next: Map<string, number>) => {
    if (
      next.size === previous.size &&
      [...next].every(([instanceId, at]) => previous.get(instanceId) === at)
    )
      return previous;
    previous = next;
    return next;
  };
}

/** The Codex ring follows the account used last; without chat history it keeps the default instance. */
export function sidebarUsageRings(
  providers: readonly ServerProvider[],
  m: MFunctionType = mFallback,
  lastUsed: ReadonlyMap<string, number> = new Map(),
  options: { readonly codexAccounts?: "recent" | "all" } = {},
) {
  const enabled = providers
    .filter((provider) => provider.enabled && provider.auth.type !== "customEndpoint")
    .sort((a, b) => {
      const checked = (provider: ServerProvider) => {
        const at = Date.parse(provider.usageLimits?.checkedAt ?? provider.checkedAt);
        return Number.isFinite(at) ? at : 0;
      };
      const usable = (provider: ServerProvider) =>
        provider.auth.status === "authenticated" &&
        !provider.usageLimits?.unavailable &&
        provider.usageLimits?.windows.some((window) => Number.isFinite(window.usedPercent));
      return Number(Boolean(usable(b))) - Number(Boolean(usable(a))) || checked(b) - checked(a);
    });
  const recentCodex = enabled
    .filter((provider) => provider.driver === "codex" && lastUsed.has(provider.instanceId))
    .sort((a, b) => lastUsed.get(b.instanceId)! - lastUsed.get(a.instanceId)!)[0];
  const codex =
    recentCodex ??
    enabled.find((provider) => provider.driver === "codex" && provider.instanceId === "codex") ??
    enabled.find((provider) => provider.driver === "codex");
  const codexProviders = enabled.filter((provider) => provider.driver === "codex");
  const email = (provider: ServerProvider) => provider.auth.email?.trim().toLowerCase();
  const label = (provider: ServerProvider) => codexAccountLabel(provider)?.toLowerCase();
  // A failed probe reports no email; its label still names an account another environment read.
  const emailByLabel = new Map(
    codexProviders.flatMap((provider) => {
      const known = email(provider);
      const name = label(provider);
      return known && name ? [[name, known] as const] : [];
    }),
  );
  const accountKey = (provider: ServerProvider) => {
    const name = label(provider);
    return (
      email(provider) || (name && emailByLabel.get(name)) || name || String(provider.instanceId)
    );
  };
  const codexAccounts =
    options.codexAccounts === "all"
      ? [
          ...new Map(
            codexProviders.map((provider) => [accountKey(provider), provider] as const).reverse(),
          ).values(),
        ].sort(
          (a, b) =>
            (lastUsed.get(b.instanceId) ?? 0) - (lastUsed.get(a.instanceId) ?? 0) ||
            a.instanceId.localeCompare(b.instanceId),
        )
      : codex
        ? [codex]
        : [];
  const personal = enabled.find(
    (provider) => provider.driver === "claudeAgent" && provider.instanceId === "claudeAgent",
  );
  const sensoneo = enabled.find(
    (provider) => provider.driver === "claudeAgent" && provider.instanceId === "claude-sensoneo",
  );
  const cursor =
    enabled.find((provider) => provider.driver === "cursor" && provider.instanceId === "cursor") ??
    enabled.find((provider) => provider.driver === "cursor");
  return {
    personal: [
      ...codexAccounts.map((provider) => accountTrack(provider, "Codex", m)),
      ...(personal ? [accountTrack(personal, "Claude", m)] : []),
    ],
    sensoneo: [
      ...(sensoneo ? [accountTrack(sensoneo, "Claude", m)] : []),
      ...(cursor ? [accountTrack(cursor, "Cursor", m)] : []),
    ],
  };
}

export function sidebarUsageReset(
  resetsAt: string | undefined,
  now: number,
  m: MFunctionType = mFallback,
): string {
  const reset = resetsAt ? Date.parse(resetsAt) : Number.NaN;
  if (!Number.isFinite(reset)) return "?";
  if (reset <= now) return m(msg("Due"));
  const days = Math.floor((reset - now) / 86_400_000);
  return days > 0 ? `${days}d` : reset - now < 60_000 ? "<1m" : formatDuration(reset - now, m);
}

export type SidebarUsageTrack = ReturnType<typeof accountTrack>;
