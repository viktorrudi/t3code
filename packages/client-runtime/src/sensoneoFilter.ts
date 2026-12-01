import type { RepositoryIdentity } from "@t3tools/contracts";

export type SensoneoFilter = "all" | "only" | "exclude";

export function parseSensoneoFilter(value: unknown): SensoneoFilter {
  return value === "only" || value === "exclude" ? value : "all";
}

export function nextSensoneoFilter(value: SensoneoFilter): SensoneoFilter {
  return value === "all" ? "only" : value === "only" ? "exclude" : "all";
}

type ProjectIdentity = {
  readonly title: string;
  readonly repositoryIdentity?:
    | Pick<RepositoryIdentity, "canonicalKey" | "origin">
    | null
    | undefined;
};

export function isSensoneoProject(project: ProjectIdentity): boolean {
  const identity = project.repositoryIdentity;
  if (identity) {
    const key = (identity.origin?.canonicalKey ?? identity.canonicalKey).toLowerCase();
    return key === "dev.azure.com/sensoneo/sensoneo-frontend/_git/sensoneo-frontend";
  }
  return ["sensoneo", "sensoneo frontend"].includes(project.title.trim().toLowerCase());
}

export function sensoneoProjectScope(
  projects: ReadonlyArray<
    ProjectIdentity & { readonly environmentId: string; readonly id: string }
  >,
  mode: SensoneoFilter,
  scope: ReadonlySet<string> | null,
): ReadonlySet<string> | null {
  if (mode === "all") return scope;
  return new Set(
    projects.flatMap((project) => {
      const key = `${project.environmentId}:${project.id}`;
      return (scope === null || scope.has(key)) && isSensoneoProject(project) === (mode === "only")
        ? [key]
        : [];
    }),
  );
}
