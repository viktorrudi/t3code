import type { ServerConfig } from "@t3tools/contracts";

export function watchModels(environmentId: string, server: ServerConfig | undefined) {
  return (server?.providers ?? [])
    .filter((p) => p.enabled && p.installed && p.status !== "error" && p.status !== "disabled")
    .flatMap((p) =>
      p.models
        .filter((m) => !m.isLegacy)
        .map((m) => ({
          id: `${environmentId}:${p.instanceId}:${m.slug}`,
          environmentId,
          instanceId: String(p.instanceId),
          model: m.slug,
          label: `${m.shortName ?? m.name} · ${p.displayName ?? p.driver}`,
        })),
    );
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
