import { sensoneoProjectScope, type SensoneoFilter } from "@t3tools/client-runtime/sensoneo-filter";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts";

export function sensoneoScopeRefs(
  projects: ReadonlyArray<EnvironmentProject>,
  mode: SensoneoFilter,
  refs: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly projectId: ProjectId;
  }> | null,
) {
  if (mode === "all") return refs;
  const keys = sensoneoProjectScope(
    projects,
    mode,
    refs === null ? null : new Set(refs.map((ref) => `${ref.environmentId}:${ref.projectId}`)),
  );
  return projects
    .filter((project) => keys?.has(`${project.environmentId}:${project.id}`))
    .map((project) => ({ environmentId: project.environmentId, projectId: project.id }));
}
