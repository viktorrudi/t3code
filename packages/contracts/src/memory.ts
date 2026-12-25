import * as Schema from "effect/Schema";

import { ScopedThreadRef } from "./environment.ts";
import { TrimmedNonEmptyString } from "./baseSchemas.ts";

/** Rule bytes one session can receive before clients warn that agents may miss some. Never blocks. */
export const MEMORY_RULE_BUDGET_BYTES = 16_000;

export const MemoryDomain = Schema.Literals(["personal", "work"]);
export type MemoryDomain = typeof MemoryDomain.Type;

export const MemoryKind = Schema.Literals(["rule", "note"]);
export type MemoryKind = typeof MemoryKind.Type;

export const MemoryStatus = Schema.Literals(["active", "retired", "pending", "dismissed"]);
export type MemoryStatus = typeof MemoryStatus.Type;

export const MemorySource = Schema.Literals([
  "user",
  "agent",
  "import-claude",
  "import-codex",
  "dream",
]);
export type MemorySource = typeof MemorySource.Type;

export const MemoryEntryId = Schema.String.check(Schema.isPattern(/^m-[a-z0-9][a-z0-9-]{3,63}$/));
export type MemoryEntryId = typeof MemoryEntryId.Type;

export const MemoryProjectSlug = Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9-]{0,63}$/));
export type MemoryProjectSlug = typeof MemoryProjectSlug.Type;

/** `personal/_all`, `personal/<slug>`, `work/_all` or `work/<slug>`: the folder decides the domain. */
export const MemoryScope = Schema.String.check(
  Schema.isPattern(/^(personal|work)\/(_all|[a-z0-9][a-z0-9-]{0,63})$/),
);
export type MemoryScope = typeof MemoryScope.Type;

const MemoryText = TrimmedNonEmptyString.check(Schema.isMaxLength(1000));
const MemoryLine = TrimmedNonEmptyString.check(Schema.isMaxLength(500));
const MemoryDate = Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/));

export const MemoryEntry = Schema.Struct({
  id: MemoryEntryId,
  /** Where the file lives: a scope, or `inbox` for suggestions. */
  location: Schema.Union([MemoryScope, Schema.Literal("inbox")]),
  /** Suggested scope of an inbox entry. */
  target: Schema.optionalKey(MemoryScope),
  kind: MemoryKind,
  status: MemoryStatus,
  source: MemorySource,
  text: MemoryText,
  why: Schema.optionalKey(MemoryLine),
  revisit: Schema.optionalKey(MemoryLine),
  until: Schema.optionalKey(MemoryDate),
  evidence: Schema.optionalKey(MemoryLine),
  sourceThread: Schema.optionalKey(ScopedThreadRef),
  machines: Schema.optionalKey(Schema.Array(TrimmedNonEmptyString)),
  providers: Schema.optionalKey(Schema.Array(TrimmedNonEmptyString)),
  created: MemoryDate,
  updated: MemoryDate,
});
export type MemoryEntry = typeof MemoryEntry.Type;

export const MemoryProject = Schema.Struct({
  slug: MemoryProjectSlug,
  title: TrimmedNonEmptyString,
  domain: MemoryDomain,
  match: Schema.Struct({
    /** Repository identity `canonicalKey`s of the T3 projects this binds. */
    repositories: Schema.Array(TrimmedNonEmptyString),
    /** T3 project titles, for projects without a repository. */
    titles: Schema.Array(TrimmedNonEmptyString),
  }),
});
export type MemoryProject = typeof MemoryProject.Type;

export const MemorySyncStatus = Schema.Struct({
  /** Short commit of the working copy, null before the first commit. */
  revision: Schema.NullOr(Schema.String),
  committedAt: Schema.NullOr(Schema.String),
  /** Last successful fetch from the hub, read from Git's FETCH_HEAD. */
  hubExchangedAt: Schema.NullOr(Schema.String),
  /** Files changed here and not yet committed by the sync job. */
  pendingChanges: Schema.Int,
  /** Local commits the hub has not received. */
  ahead: Schema.Int,
  /** Contents of `.sync-blocked` when sync is stopped for repair. */
  blocked: Schema.NullOr(Schema.String),
  stalledSince: Schema.optionalKey(Schema.NullOr(Schema.String)),
});
export type MemorySyncStatus = typeof MemorySyncStatus.Type;

export const MemorySnapshot = Schema.Struct({
  /** Changes whenever any entry or binding changes; edits must name the one they saw. */
  revision: Schema.String,
  /** Unlike the edit revision, excludes the environment-local checkout path. */
  contentRevision: Schema.optionalKey(Schema.String),
  available: Schema.Boolean,
  unconfigured: Schema.optionalKey(Schema.Boolean),
  storePath: Schema.String,
  /** Why the store cannot be read, when `available` is false. */
  problem: Schema.optionalKey(Schema.String),
  /** This environment's label, shown as the machine the snapshot came from. */
  machine: Schema.String,
  projects: Schema.Array(MemoryProject),
  entries: Schema.Array(MemoryEntry),
  /** Files that failed to parse, by store-relative path. */
  invalid: Schema.Array(Schema.Struct({ path: Schema.String, problem: Schema.String })),
  sync: Schema.NullOr(MemorySyncStatus),
  ruleBudgetBytes: Schema.Int,
});
export type MemorySnapshot = typeof MemorySnapshot.Type;

export const MemoryEdit = Schema.Union([
  /** Moves an inbox suggestion into a scope as an active entry. */
  Schema.Struct({
    type: Schema.Literal("accept"),
    id: MemoryEntryId,
    kind: MemoryKind,
    scope: MemoryScope,
    text: Schema.optionalKey(MemoryText),
  }),
  Schema.Struct({ type: Schema.Literal("dismiss"), id: MemoryEntryId }),
  /** Brings a dismissed suggestion back to the inbox. */
  Schema.Struct({ type: Schema.Literal("reopen"), id: MemoryEntryId }),
  Schema.Struct({
    type: Schema.Literal("create"),
    scope: MemoryScope,
    kind: MemoryKind,
    text: MemoryText,
    why: Schema.optionalKey(MemoryLine),
  }),
  /** Absent fields stay; `null` clears an optional field. */
  Schema.Struct({
    type: Schema.Literal("update"),
    id: MemoryEntryId,
    text: Schema.optionalKey(MemoryText),
    kind: Schema.optionalKey(MemoryKind),
    scope: Schema.optionalKey(MemoryScope),
    status: Schema.optionalKey(Schema.Literals(["active", "retired"])),
    why: Schema.optionalKey(Schema.NullOr(MemoryLine)),
    revisit: Schema.optionalKey(Schema.NullOr(MemoryLine)),
    until: Schema.optionalKey(Schema.NullOr(MemoryDate)),
  }),
  /** Binds a T3 project to a memory project, creating the memory project when it is new. */
  Schema.Struct({
    type: Schema.Literal("bindProject"),
    slug: MemoryProjectSlug,
    title: TrimmedNonEmptyString,
    domain: MemoryDomain,
    repository: Schema.optionalKey(TrimmedNonEmptyString),
    projectTitle: Schema.optionalKey(TrimmedNonEmptyString),
  }),
]);
export type MemoryEdit = typeof MemoryEdit.Type;

export const MemoryEditInput = Schema.Struct({
  expectedRevision: Schema.String,
  edit: MemoryEdit,
});
export type MemoryEditInput = typeof MemoryEditInput.Type;

export class MemoryError extends Schema.TaggedError<MemoryError>()("MemoryError", {
  reason: Schema.Literals(["unavailable", "conflict", "notFound", "invalid", "budget", "storage"]),
  detail: Schema.optional(Schema.String),
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    if (this.detail !== undefined) return this.detail;
    switch (this.reason) {
      case "unavailable":
        return "The memory store is not available on this environment.";
      case "conflict":
        return "Memory changed on another device. Review the latest version and try again.";
      case "notFound":
        return "That memory no longer exists.";
      case "invalid":
        return "That memory change is not valid.";
      // Only servers that still enforce the budget send this.
      case "budget":
        return "Rules for this project are over budget. Turn a rule into a note or retire one first.";
      case "storage":
        return "The memory store could not be written.";
    }
  }
}

/** The scopes whose rules a session in this memory project receives, most specific last. */
export const memoryScopesFor = (
  project: Pick<MemoryProject, "slug" | "domain"> | null,
): ReadonlyArray<MemoryScope> =>
  project === null
    ? ["personal/_all"]
    : project.domain === "work"
      ? ["personal/_all", "work/_all", `work/${project.slug}`]
      : ["personal/_all", `personal/${project.slug}`];

const memoryRuleBytes = (entry: Pick<MemoryEntry, "text" | "why">): number =>
  new TextEncoder().encode(entry.why === undefined ? entry.text : `${entry.text} ${entry.why}`)
    .length;

/** Active rule bytes a session in each scope combination receives. */
export const memoryRuleBytesFor = (
  entries: ReadonlyArray<MemoryEntry>,
  scopes: ReadonlyArray<MemoryScope>,
): number =>
  entries
    .filter(
      (entry) =>
        entry.kind === "rule" &&
        entry.status === "active" &&
        entry.location !== "inbox" &&
        scopes.includes(entry.location),
    )
    .reduce((total, entry) => total + memoryRuleBytes(entry), 0);
