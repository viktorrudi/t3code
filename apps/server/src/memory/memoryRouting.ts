import {
  MEMORY_RULE_BUDGET_BYTES,
  memoryRuleBytesFor,
  memoryScopesFor,
  type MemoryEntry,
  type MemoryProject,
  type MemoryScope,
} from "@t3tools/contracts";

export interface MemoryProjectQuery {
  /** The T3 project's repository identity `canonicalKey`, when it has one. */
  readonly repositoryKey: string | null;
  readonly title: string;
}

const normalized = (value: string) => value.trim().toLowerCase();

/** A repository match wins over a title match; no match means personal-wide memory only. */
export const resolveMemoryProject = (
  projects: ReadonlyArray<MemoryProject>,
  query: MemoryProjectQuery,
): MemoryProject | null => {
  const repository = query.repositoryKey === null ? null : normalized(query.repositoryKey);
  if (repository !== null) {
    const byRepository = projects.find((project) =>
      project.match.repositories.some((key) => normalized(key) === repository),
    );
    if (byRepository) return byRepository;
  }
  const title = normalized(query.title);
  return (
    projects.find((project) => project.match.titles.some((name) => normalized(name) === title)) ??
    null
  );
};

export const scopeLabel = (scope: MemoryScope, projects: ReadonlyArray<MemoryProject>): string => {
  const [domain, folder] = scope.split("/");
  if (folder === "_all") return domain === "work" ? "All work projects" : "All projects";
  return projects.find((project) => project.slug === folder)?.title ?? folder ?? scope;
};

export interface MemorySessionFilter {
  /** This environment's machine names, matched against an entry's `machines`. */
  readonly machines: ReadonlyArray<string>;
  /** The session's provider names, matched against an entry's `providers`. */
  readonly providers: ReadonlyArray<string>;
}

const appliesTo = (values: ReadonlyArray<string> | undefined, accepted: ReadonlyArray<string>) =>
  values === undefined ||
  values.length === 0 ||
  values.some((value) => accepted.some((candidate) => normalized(candidate) === normalized(value)));

/** Active entries a session in this memory project receives, grouped in scope order. */
export const sessionEntries = (
  entries: ReadonlyArray<MemoryEntry>,
  project: MemoryProject | null,
  filter: MemorySessionFilter,
) =>
  memoryScopesFor(project).map((scope) => ({
    scope,
    entries: entries.filter(
      (entry) =>
        entry.location === scope &&
        entry.status === "active" &&
        appliesTo(entry.machines, filter.machines) &&
        appliesTo(entry.providers, filter.providers),
    ),
  }));

/** Every scope combination a change to `scope` affects, with its rule bytes after the change. */
export const budgetAfter = (
  entries: ReadonlyArray<MemoryEntry>,
  projects: ReadonlyArray<MemoryProject>,
  scope: MemoryScope,
): { readonly bytes: number; readonly label: string } => {
  const [domain, folder] = scope.split("/");
  const affected: ReadonlyArray<MemoryProject | null> =
    folder === "_all"
      ? [
          ...(domain === "personal" ? [null] : []),
          ...projects.filter((project) => domain === "personal" || project.domain === domain),
        ]
      : projects.filter((project) => project.slug === folder && project.domain === domain);
  if (scope === "work/_all" && affected.length === 0) {
    return {
      bytes: memoryRuleBytesFor(entries, ["personal/_all", "work/_all"]),
      label: "All work projects",
    };
  }
  const combinations = affected.length === 0 ? [null] : affected;
  return combinations
    .map((project) => ({
      bytes: memoryRuleBytesFor(entries, memoryScopesFor(project)),
      label: project?.title ?? "All projects",
    }))
    .reduce((worst, next) => (next.bytes > worst.bytes ? next : worst));
};

export const overBudget = (bytes: number) => bytes > MEMORY_RULE_BUDGET_BYTES;

/** The rules block a session receives, or null when it has nothing to say. */
export const memoryInstructionText = (input: {
  readonly projects: ReadonlyArray<MemoryProject>;
  readonly groups: ReturnType<typeof sessionEntries>;
}): string | null => {
  const rules = input.groups
    .map(({ scope, entries }) => ({
      label: scopeLabel(scope, input.projects),
      rules: entries.filter((entry) => entry.kind === "rule"),
    }))
    .filter((group) => group.rules.length > 0);
  const notes = input.groups.reduce(
    (total, group) => total + group.entries.filter((entry) => entry.kind === "note").length,
    0,
  );
  if (rules.length === 0 && notes === 0) return null;
  const lines = ["Follow these user-approved T3 decisions unless the current request conflicts."];
  for (const group of rules) {
    lines.push("", `${group.label}:`);
    for (const rule of group.rules) {
      lines.push(`- ${rule.text}${rule.why === undefined ? "" : ` (Why: ${rule.why})`}`);
    }
  }
  lines.push(
    "",
    notes > 0
      ? `Use memory_search for relevant details from ${notes} saved ${notes === 1 ? "note" : "notes"}.`
      : "Search past notes with the memory_search tool when it is available.",
    "When the user makes a decision that should last beyond this task, propose it with memory_suggest. It is saved only after the user approves it in T3.",
  );
  return lines.join("\n");
};
