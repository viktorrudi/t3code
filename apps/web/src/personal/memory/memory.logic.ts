import {
  memoryRuleBytesFor,
  memoryScopesFor,
  type MemoryEntry,
  type MemoryProject,
  type MemorySnapshot,
} from "@t3tools/contracts";

const normalized = (name: string) => name.trim().toLowerCase();

export function bindingFor(projects: readonly MemoryProject[], title: string, repository?: string) {
  const byRepository =
    repository &&
    projects.find((project) =>
      project.match.repositories.some((key) => normalized(key) === normalized(repository)),
    );
  return (
    byRepository ||
    projects.find((project) =>
      project.match.titles.some((name) => normalized(name) === normalized(title)),
    )
  );
}

export function scopeFor(entry: MemoryEntry) {
  return entry.location === "inbox" ? entry.target : entry.location;
}

export function projectScope(project: MemoryProject) {
  return `${project.domain}/${project.slug}`;
}

export function filterByScope(
  entries: readonly MemoryEntry[],
  projects: readonly MemoryProject[],
  scope: string,
) {
  const project = projects.find((item) => projectScope(item) === scope);
  const inherited = project ? memoryScopesFor(project) : [];
  return entries.filter(
    (entry) =>
      !scope ||
      scopeFor(entry) === scope ||
      (entry.status === "active" && inherited.includes(entry.location)),
  );
}

// A global rule must fit even in the project with the least room left.
export function ruleBudget(
  snapshot: Pick<MemorySnapshot, "entries" | "projects" | "ruleBudgetBytes">,
  scope: string,
) {
  const sessions = [
    { scope: "personal/_all", scopes: memoryScopesFor(null) },
    { scope: "work/_all", scopes: ["personal/_all", "work/_all"] },
    ...snapshot.projects.map((project) => ({
      scope: projectScope(project),
      scopes: memoryScopesFor(project),
    })),
  ];
  const candidates = sessions.filter((session) => !scope || session.scopes.includes(scope));
  const totals = candidates.map((session) => ({
    ...session,
    remaining: snapshot.ruleBudgetBytes - memoryRuleBytesFor(snapshot.entries, session.scopes),
  }));
  return totals.sort((left, right) => left.remaining - right.remaining)[0];
}

export function swipeDecision(x: number, y: number) {
  if (Math.abs(x) < 80 || Math.abs(x) < 2 * Math.abs(y)) return null;
  return x < 0 ? "dismiss" : "note";
}
