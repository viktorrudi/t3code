import * as DateTime from "effect/DateTime";
import {
  isListedThreadLineage,
  type OrchestrationV2ThreadShell,
  ProjectId,
  ProviderInstanceId,
  resolveProjectProviderInstanceEnabled,
  type ServerConfig,
} from "@t3tools/contracts";

// A project can turn providers off, so pass its ID when the list is for one project.
export function watchModels(
  environmentId: string,
  server: ServerConfig | undefined,
  projectId?: string,
) {
  const favorites = server?.settings.favorites ?? [];
  const hidden = server?.settings.providerModelPreferences ?? {};
  return (server?.providers ?? [])
    .filter((p) => p.enabled && p.installed && p.status !== "error" && p.status !== "disabled")
    .filter(
      (p) =>
        !projectId ||
        !server ||
        resolveProjectProviderInstanceEnabled(
          server.settings,
          ProjectId.make(projectId),
          ProviderInstanceId.make(p.instanceId),
        ),
    )
    .flatMap((p) => {
      const provider = p.displayName ?? p.driver;
      return p.models
        .map((m) => ({
          id: `${environmentId}:${p.instanceId}:${m.slug}`,
          environmentId,
          instanceId: String(p.instanceId),
          model: m.slug,
          name: m.shortName ?? m.name,
          provider,
          driver: String(p.driver),
          label: `${m.shortName ?? m.name} · ${provider}`,
          favorite: favorites.some((f) => f.provider === p.instanceId && f.model === m.slug),
          legacy: !!m.isLegacy || !!hidden[p.instanceId]?.hiddenModels.includes(m.slug),
        }))
        .filter((m) => m.favorite || !m.legacy)
        .map(({ legacy: _, ...m }) => m);
    });
}
type WatchModelOption = ReturnType<typeof watchModels>[number];
type DefaultModel = { readonly instanceId: string; readonly model: string };
// A default on a disabled provider would fail to launch, so prefer the same model elsewhere.
export function launchModel(
  models: readonly WatchModelOption[],
  selection: DefaultModel | null | undefined,
) {
  const option = selection
    ? (models.find((m) => m.instanceId === selection.instanceId && m.model === selection.model) ??
      models.find((m) => m.model === selection.model))
    : undefined;
  const pick = option ?? models[0];
  if (!pick) return undefined;
  return {
    option: pick,
    selection:
      selection && option
        ? { ...selection, instanceId: pick.instanceId }
        : { instanceId: pick.instanceId, model: pick.model },
  };
}
// Options such as reasoning effort belong to the provider, so only a same-provider switch keeps them.
export function replyModel(
  current: DefaultModel & Record<string, unknown>,
  picked: Pick<WatchModelOption, "instanceId" | "model"> | undefined,
) {
  if (!picked || (picked.instanceId === current.instanceId && picked.model === current.model))
    return undefined;
  return picked.instanceId === current.instanceId
    ? { ...current, model: picked.model }
    : { instanceId: picked.instanceId, model: picked.model };
}
type UsedThread = Pick<
  OrchestrationV2ThreadShell,
  | "projectId"
  | "lineage"
  | "delegatedFrom"
  | "archivedAt"
  | "modelSelection"
  | "createdAt"
  | "latestUserAuthoredMessageAt"
>;
// Only chats the user started count: agents launch subagents and delegated tasks on other models.
export function lastUsed(threads: Iterable<UsedThread>, projectId: string) {
  let latest: { at: number; selection: UsedThread["modelSelection"] } | undefined;
  for (const t of threads) {
    if (t.projectId !== projectId || t.archivedAt || t.delegatedFrom) continue;
    if (!isListedThreadLineage(t.lineage)) continue;
    const at = DateTime.toEpochMillis(t.latestUserAuthoredMessageAt ?? t.createdAt);
    if (!latest || at > latest.at) latest = { at, selection: t.modelSelection };
  }
  return latest;
}
