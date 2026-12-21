import {
  MemoryEntry,
  MemoryProject,
  MemoryScope,
  type MemoryEntryId,
  type MemoryProject as MemoryProjectType,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/;
const decodeEntry = Schema.decodeUnknownExit(MemoryEntry);
const isScope = Schema.is(MemoryScope);
const decodeProjects = Schema.decodeUnknownExit(
  Schema.Struct({ version: Schema.Literal(1), projects: Schema.Array(MemoryProject) }),
);

export type ParsedEntryFile =
  | { readonly _tag: "entry"; readonly entry: MemoryEntry }
  | { readonly _tag: "invalid"; readonly problem: string };

/** `personal/_all/m-x.md` → `personal/_all`; `inbox/m-x.md` → `inbox`; anything else → null. */
const locationOfPath = (relativePath: string): MemoryEntry["location"] | null => {
  const parts = relativePath.split("/");
  if (parts.length === 2 && parts[0] === "inbox") return "inbox";
  if (parts.length !== 3) return null;
  const scope = `${parts[0]}/${parts[1]}`;
  return isScope(scope) ? scope : null;
};

export const entryPath = (location: MemoryEntry["location"], id: MemoryEntryId): string =>
  `${location}/${id}.md`;

const asText = (value: unknown) =>
  value instanceof Date ? value.toISOString().slice(0, 10) : value;

export const parseEntryFile = (relativePath: string, content: string): ParsedEntryFile => {
  const location = locationOfPath(relativePath);
  if (location === null) return { _tag: "invalid", problem: "Not in a memory folder." };
  const match = FRONTMATTER.exec(content);
  if (!match) return { _tag: "invalid", problem: "Missing frontmatter." };
  let fields: unknown;
  try {
    fields = parseYaml(match[1] ?? "");
  } catch (cause) {
    return { _tag: "invalid", problem: `Unreadable frontmatter: ${String(cause)}` };
  }
  if (typeof fields !== "object" || fields === null || Array.isArray(fields)) {
    return { _tag: "invalid", problem: "Frontmatter is not a mapping." };
  }
  // YAML reads unquoted dates as Date; the format stores plain YYYY-MM-DD.
  const record = Object.fromEntries(
    Object.entries(fields).map(([key, value]) => [key, asText(value)]),
  );
  const exit = decodeEntry({ ...record, location, text: (match[2] ?? "").trim() });
  if (exit._tag === "Failure") {
    return { _tag: "invalid", problem: "Frontmatter does not match the memory format." };
  }
  const inboxStatus = exit.value.status === "pending" || exit.value.status === "dismissed";
  if (
    (location === "inbox") !== inboxStatus ||
    (location !== "inbox" && exit.value.target !== undefined)
  ) {
    return { _tag: "invalid", problem: "Status or target does not match the entry folder." };
  }
  const expectedName = `${exit.value.id}.md`;
  if (!relativePath.endsWith(`/${expectedName}`)) {
    return { _tag: "invalid", problem: `File name must be ${expectedName}.` };
  }
  return { _tag: "entry", entry: exit.value };
};

const FIELD_ORDER = [
  "id",
  "kind",
  "status",
  "source",
  "target",
  "created",
  "updated",
  "why",
  "revisit",
  "until",
  "evidence",
  "sourceThread",
  "machines",
  "providers",
] as const satisfies ReadonlyArray<keyof MemoryEntry>;

export const serializeEntry = (entry: MemoryEntry): string => {
  const fields = Object.fromEntries(
    FIELD_ORDER.flatMap((key) => (entry[key] === undefined ? [] : [[key, entry[key]]])),
  );
  return `---\n${stringifyYaml(fields, { lineWidth: 0 }).trimEnd()}\n---\n${entry.text}\n`;
};

export type ParsedProjects =
  | { readonly _tag: "projects"; readonly projects: ReadonlyArray<MemoryProjectType> }
  | { readonly _tag: "invalid"; readonly problem: string };

export const parseProjectsFile = (content: string): ParsedProjects => {
  let json: unknown;
  try {
    json = JSON.parse(content);
  } catch {
    return { _tag: "invalid", problem: "projects.json is not valid JSON." };
  }
  const exit = decodeProjects(json);
  if (exit._tag === "Failure") {
    return { _tag: "invalid", problem: "projects.json does not match the memory format." };
  }
  const slugs = new Set<string>();
  for (const project of exit.value.projects) {
    if (slugs.has(project.slug)) {
      return { _tag: "invalid", problem: `projects.json repeats ${project.slug}.` };
    }
    slugs.add(project.slug);
  }
  for (const field of ["repositories", "titles"] as const) {
    const owners = new Map<string, string>();
    for (const project of exit.value.projects) {
      for (const value of project.match[field]) {
        const key = value.toLowerCase();
        const owner = owners.get(key);
        if (owner && owner !== project.slug)
          return { _tag: "invalid", problem: `${value} is already bound to ${owner}.` };
        owners.set(key, project.slug);
      }
    }
  }
  return { _tag: "projects", projects: exit.value.projects };
};

export const serializeProjects = (projects: ReadonlyArray<MemoryProjectType>): string =>
  `${JSON.stringify({ version: 1, projects }, null, 2)}\n`;
