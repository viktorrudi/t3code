import type { EnvironmentProject } from "./state/models.ts";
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

export function bindingKey(project: EnvironmentProject) {
  const repository = project.repositoryIdentity?.canonicalKey;
  return repository
    ? "repo:" + repository.trim().toLowerCase()
    : "title:" + project.title.trim().toLowerCase();
}

export function memoryBindings(
  projects: readonly MemoryProject[],
  local: readonly EnvironmentProject[],
) {
  const unbound = new Map<string, EnvironmentProject>();
  const bound = new Map<MemoryProject, EnvironmentProject>();
  for (const project of local) {
    if (project.archivedAt || project.isScratch) continue;
    const repository = project.repositoryIdentity?.canonicalKey;
    const memory = bindingFor(projects, project.title, repository);
    if (memory) {
      if (!bound.has(memory)) bound.set(memory, project);
    } else {
      unbound.set(bindingKey(project), project);
    }
  }
  return { bound, unbound: [...unbound.values()] };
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

export const SWIPE_COMMIT_DISTANCE = 96;

// A touch picks an axis once it has moved far enough to tell a swipe from a scroll.
export function swipeAxis(x: number, y: number) {
  if (Math.hypot(x, y) < 10) return null;
  return Math.abs(x) > 2 * Math.abs(y) ? "x" : "y";
}

export function swipeDecision(x: number, y: number) {
  if (Math.abs(x) < SWIPE_COMMIT_DISTANCE || Math.abs(x) < 2 * Math.abs(y)) return null;
  return x < 0 ? "dismiss" : "note";
}

export function memoryDate(value: string, today: string, locale: string) {
  // Entries have a calendar date, with no time or offset.
  const day = Date.parse(value);
  const days = (day - Date.parse(today)) / 86_400_000;
  if (!Number.isFinite(days)) return { label: value, full: value };
  const full = new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: "UTC" }).format(day);
  const label =
    Math.abs(days) < 30
      ? new Intl.RelativeTimeFormat(locale, { numeric: "auto" }).format(days, "day")
      : new Intl.DateTimeFormat(locale, {
          day: "numeric",
          month: "short",
          timeZone: "UTC",
          ...(today.slice(0, 4) === value.slice(0, 4) ? {} : { year: "numeric" }),
        }).format(day);
  return { label, full };
}
