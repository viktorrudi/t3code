import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Hex from "effect/encoding/Hex";
import * as Option from "effect/Option";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";
import * as NodeOS from "node:os";

import {
  MEMORY_RULE_BUDGET_BYTES,
  MemoryError,
  memoryScopesFor,
  type MemoryEditInput,
  type MemoryEntry,
  type MemoryEntryId,
  type MemoryKind,
  type MemoryProject,
  type MemoryScope,
  type MemorySnapshot,
  type MemorySyncStatus,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as ServerSettings from "../serverSettings.ts";
import {
  entryPath,
  parseEntryFile,
  parseProjectsFile,
  serializeEntry,
  serializeProjects,
} from "./memoryFiles.ts";
import {
  budgetAfter,
  memoryInstructionText,
  overBudget,
  resolveMemoryProject,
  scopeLabel,
  sessionEntries,
  type MemoryProjectQuery,
} from "./memoryRouting.ts";

/** Where a session's memory comes from: its T3 project and provider. */
export interface MemorySessionQuery extends MemoryProjectQuery {
  readonly provider: string;
  readonly instance?: string;
}

export interface MemorySearchHit {
  readonly id: MemoryEntryId;
  readonly kind: MemoryKind;
  readonly scope: string;
  readonly text: string;
  readonly why?: string;
}

export class MemoryStore extends Context.Service<
  MemoryStore,
  {
    readonly changes: (statusOnly?: boolean) => Stream.Stream<MemorySnapshot>;
    readonly snapshot: Effect.Effect<MemorySnapshot>;
    readonly edit: (input: MemoryEditInput) => Effect.Effect<MemorySnapshot, MemoryError>;
    /** The rules block for a session, or null when memory has nothing for it. */
    readonly instructionsFor: (query: MemorySessionQuery) => Effect.Effect<string | null>;
    readonly search: (input: {
      readonly session: MemorySessionQuery;
      readonly query: string;
      readonly limit: number;
    }) => Effect.Effect<ReadonlyArray<MemorySearchHit>, MemoryError>;
    /** Adds a pending inbox suggestion; never an active entry. */
    readonly suggest: (input: {
      readonly session: MemorySessionQuery;
      readonly text: string;
      readonly kind: MemoryKind;
      readonly why?: string;
      readonly projectWide: boolean;
      readonly sourceThread: ScopedThreadRef;
    }) => Effect.Effect<{ readonly id: MemoryEntryId; readonly target?: MemoryScope }, MemoryError>;
  }
>()("t3/memory/MemoryStore") {}

const DEFAULT_STORE = "Documents/Repositories/memory-store";
const ENTRY_ROOTS = ["personal", "work", "inbox"] as const;

const today = DateTime.now.pipe(Effect.map((now) => DateTime.formatIso(now).slice(0, 10)));
interface LoadedStore {
  readonly root: string;
  readonly problem?: string;
  readonly unconfigured?: boolean;
  readonly projects: ReadonlyArray<MemoryProject>;

  readonly entries: ReadonlyArray<MemoryEntry>;
  readonly invalid: ReadonlyArray<{ readonly path: string; readonly problem: string }>;
  readonly revision: string;
  readonly contentRevision?: string;
}

const isMemoryError = Schema.is(MemoryError);
const storageError = (cause: unknown) =>
  isMemoryError(cause) ? cause : new MemoryError({ reason: "storage", cause });

const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const settings = yield* ServerSettings.ServerSettingsService;
  const processes = yield* ProcessRunner.ProcessRunner;
  const environment = yield* ServerEnvironment.ServerEnvironment;
  const home = yield* HostProcess.HomeDirectory;
  const writes = yield* Semaphore.make(1);
  const random = yield* SecureRandom.SecureRandom;
  const digest = yield* Digest.Digest;
  const suffix = random.randomBytes(8).pipe(Effect.map(Hex.encode), Effect.orDie);
  const newId = (date: string) =>
    suffix.pipe(Effect.map((id) => `m-${date.replaceAll("-", "")}-${id}`));

  const machine = (yield* environment.getDescriptor).label;
  const machineNames = [machine, NodeOS.hostname(), NodeOS.hostname().split(".")[0] ?? ""].filter(
    Boolean,
  );

  const defaultRoot = path.join(home, DEFAULT_STORE);
  const storeRoot = settings.getSettings.pipe(
    Effect.map((current) => {
      const configured = current.memoryStorePath.trim();
      if (configured === "") return defaultRoot;
      return configured.startsWith("~/") ? path.join(home, configured.slice(2)) : configured;
    }),
    Effect.orElseSucceed(() => defaultRoot),
  );

  const fingerprint = (value: string) =>
    digest
      .digest(Digest.sha256, new TextEncoder().encode(value))
      .pipe(Effect.map(Hex.encode), Effect.orDie);
  const readText = (file: string) => fs.readFileString(file);

  let hasStore = false;
  const load = Effect.fn("MemoryStore.load")(function* (session?: MemorySessionQuery) {
    const root = yield* storeRoot;
    const unavailable = (problem: string): LoadedStore => ({
      root,
      problem,
      projects: [],
      entries: [],
      invalid: [],
      revision: "unavailable",
    });
    const exists = yield* fs
      .exists(path.join(root, "projects.json"))
      .pipe(Effect.orElseSucceed(() => false));
    if (!exists)
      return {
        ...unavailable(`No memory store at ${root}.`),
        unconfigured:
          !hasStore &&
          root === defaultRoot &&
          !(yield* fs.exists(root).pipe(Effect.orElseSucceed(() => true))),
      };
    hasStore = true;
    const projectsContent = yield* readText(path.join(root, "projects.json")).pipe(
      Effect.orElseSucceed(() => ""),
    );
    const projects = parseProjectsFile(projectsContent);
    const invalid = new Map<string, string>();
    if (projects._tag === "invalid") return unavailable(projects.problem);
    const entries: Array<MemoryEntry> = [];
    const contents = [projectsContent];
    const scopes = session && memoryScopesFor(resolveMemoryProject(projects.projects, session));
    // A merge can leave the same id in two scopes. Check names across scopes without
    // opening the contents of files outside this session's domain.
    const seen = new Map<string, string>();
    const duplicates = new Set<string>();
    for (const top of ENTRY_ROOTS) {
      const folders =
        top === "inbox"
          ? [""]
          : yield* fs.readDirectory(path.join(root, top)).pipe(Effect.orElseSucceed(() => []));
      for (const folder of [...folders].sort()) {
        const directory = path.join(root, top, folder);
        const names = yield* fs.readDirectory(directory).pipe(Effect.orElseSucceed(() => []));
        for (const name of [...names].sort()) {
          if (!name.endsWith(".md")) continue;
          const relative = folder === "" ? `${top}/${name}` : `${top}/${folder}/${name}`;
          const previous = seen.get(name);
          if (previous !== undefined) {
            const problem = "Duplicate memory id. Reconcile both files before using this memory.";
            invalid.set(previous, problem);
            duplicates.add(name);
            invalid.set(relative, problem);
          } else seen.set(name, relative);
          if (scopes && !scopes.includes(`${top}/${folder}`)) continue;
          const content = yield* readText(path.join(directory, name)).pipe(
            Effect.orElseSucceed(() => null),
          );
          if (content === null) {
            if (previous === undefined) invalid.set(relative, "Cannot read file.");
            continue;
          }
          contents.push(relative, content);
          const parsed = parseEntryFile(relative, content);
          if (parsed._tag === "entry") entries.push(parsed.entry);
          else if (previous === undefined) invalid.set(relative, parsed.problem);
        }
      }
    }
    const contentRevision = yield* fingerprint(contents.join("\0"));
    return {
      root,
      projects: projects.projects,
      entries: entries.filter((entry) => !duplicates.has(entry.id + ".md")),
      invalid: Array.from(invalid, ([path, problem]) => ({ path, problem })),
      contentRevision,
      revision: yield* fingerprint(root + "\0" + contentRevision),
    } satisfies LoadedStore;
  });

  const git = (root: string, args: ReadonlyArray<string>) =>
    processes.run({ command: "git", args: ["-C", root, ...args], timeout: "10 seconds" }).pipe(
      Effect.map((output) => (output.code === 0 ? output.stdout.trim() : null)),
      Effect.orElseSucceed(() => null),
    );

  const syncStatus = Effect.fn("MemoryStore.syncStatus")(function* (root: string) {
    const info = yield* git(root, ["rev-parse", "--absolute-git-dir", "--short", "HEAD"]);
    const [gitDir, revision] = info?.split(/\r?\n/) ?? [];
    if (!gitDir || !revision) return null;
    const [committedAt, porcelain, ahead] = yield* Effect.all(
      [
        git(root, ["log", "-1", "--format=%cI"]),
        git(root, ["--no-optional-locks", "status", "--porcelain", "--untracked-files=all"]),
        git(root, ["rev-list", "--count", "@{upstream}..HEAD"]),
      ],
      { concurrency: "unbounded" },
    );
    const fetchHead = yield* fs.stat(path.join(gitDir, "FETCH_HEAD")).pipe(
      Effect.map((info) => Option.getOrUndefined(info.mtime)),
      Effect.orElseSucceed(() => undefined),
    );
    const stalledSince = yield* readText(path.join(gitDir, "store-sync", "stalled-since")).pipe(
      Effect.map((text) =>
        /^\d{1,11}$/.test(text.trim())
          ? DateTime.formatIso(DateTime.makeUnsafe(Number(text) * 1000))
          : null,
      ),
      Effect.orElseSucceed(() => null),
    );
    const blocked = yield* readText(path.join(root, ".sync-blocked")).pipe(
      Effect.map((text) => text.trim() || "Sync is blocked."),
      Effect.orElseSucceed(() => null),
    );
    return {
      revision,
      committedAt,
      stalledSince,
      hubExchangedAt: fetchHead === undefined ? null : fetchHead.toISOString(),
      pendingChanges: porcelain === null || porcelain === "" ? 0 : porcelain.split("\n").length,
      ahead: Number(ahead ?? 0) || 0,
      blocked,
    } satisfies MemorySyncStatus;
  });

  const toSnapshot = (loaded: LoadedStore, sync: MemorySyncStatus | null): MemorySnapshot => ({
    revision: loaded.revision,
    ...(loaded.contentRevision ? { contentRevision: loaded.contentRevision } : {}),
    available: loaded.problem === undefined,
    ...(loaded.unconfigured ? { unconfigured: true } : {}),
    storePath: loaded.root,
    ...(loaded.problem === undefined ? {} : { problem: loaded.problem }),
    machine,
    projects: loaded.projects,
    entries: loaded.entries,
    invalid: loaded.invalid,
    sync,
    ruleBudgetBytes: MEMORY_RULE_BUDGET_BYTES,
  });

  const changes = yield* SubscriptionRef.make(0);
  const changed = SubscriptionRef.update(changes, (n) => n + 1);
  const snapshot = Effect.gen(function* () {
    const loaded = yield* writes.withPermits(1)(load());
    return toSnapshot(loaded, loaded.problem === undefined ? yield* syncStatus(loaded.root) : null);
  });

  const writeFile = Effect.fn("MemoryStore.writeFile")(function* (
    root: string,
    relative: string,
    content: string,
  ) {
    if (yield* fs.exists(path.join(root, ".sync-blocked"))) {
      return yield* new MemoryError({
        reason: "unavailable",
        detail: "Resolve the memory sync block before saving changes.",
      });
    }
    const target = path.join(root, relative);
    yield* fs.makeDirectory(path.dirname(target), { recursive: true });
    const temporary = `${target}.${yield* suffix}.tmp`;
    yield* fs.writeFileString(temporary, content);
    yield* fs.rename(temporary, target);
  });

  const findEntry = (loaded: LoadedStore, id: MemoryEntryId) =>
    Effect.fromNullishOr(loaded.entries.find((entry) => entry.id === id)).pipe(
      Effect.mapError(() => new MemoryError({ reason: "notFound" })),
    );

  const checkBudget = Effect.fn("MemoryStore.checkBudget")(function* (
    loaded: LoadedStore,
    before: MemoryEntry | undefined,
    after: MemoryEntry,
  ) {
    if (after.kind !== "rule" || after.status !== "active" || after.location === "inbox") return;
    const without = loaded.entries.filter((entry) => entry.id !== after.id);
    const next = budgetAfter([...without, after], loaded.projects, after.location);
    const previous = budgetAfter(
      before === undefined ? without : loaded.entries,
      loaded.projects,
      after.location,
    );
    if (overBudget(next.bytes) && next.bytes > previous.bytes) {
      return yield* new MemoryError({
        reason: "budget",
        detail: `Rules for ${next.label} would use ${next.bytes} of ${MEMORY_RULE_BUDGET_BYTES} bytes. Make one a note or retire one first.`,
      });
    }
  });

  const projectForScope = (loaded: LoadedStore, scope: MemoryScope) => {
    const [domain, folder] = scope.split("/");
    if (folder === "_all") return Effect.void;
    return loaded.projects.some((project) => project.slug === folder && project.domain === domain)
      ? Effect.void
      : Effect.fail(
          new MemoryError({ reason: "invalid", detail: `No ${domain} memory project ${folder}.` }),
        );
  };

  const putEntry = Effect.fn("MemoryStore.putEntry")(function* (
    loaded: LoadedStore,
    before: MemoryEntry | undefined,
    after: MemoryEntry,
  ) {
    yield* writeFile(loaded.root, entryPath(after.location, after.id), serializeEntry(after));
    if (before !== undefined && before.location !== after.location) {
      yield* fs.remove(path.join(loaded.root, entryPath(before.location, before.id)));
    }
  });

  const applyEdit = Effect.fn("MemoryStore.applyEdit")(function* (
    loaded: LoadedStore,
    input: MemoryEditInput,
  ) {
    const date = yield* today;
    const edit = input.edit;
    switch (edit.type) {
      case "accept": {
        const entry = yield* findEntry(loaded, edit.id);
        if (entry.location !== "inbox" || entry.status !== "pending")
          return yield* new MemoryError({ reason: "invalid" });
        yield* projectForScope(loaded, edit.scope);
        const { target: _target, ...rest } = entry;
        const accepted: MemoryEntry = {
          ...rest,
          location: edit.scope,
          kind: edit.kind,
          status: "active",
          ...(edit.text === undefined ? {} : { text: edit.text }),
          updated: date,
        };
        yield* checkBudget(loaded, undefined, accepted);
        return yield* putEntry(loaded, entry, accepted);
      }
      case "dismiss":
      case "reopen": {
        const entry = yield* findEntry(loaded, edit.id);
        if (entry.location !== "inbox") return yield* new MemoryError({ reason: "invalid" });
        const status = edit.type === "dismiss" ? "dismissed" : "pending";
        return yield* putEntry(loaded, entry, { ...entry, status, updated: date });
      }
      case "create": {
        yield* projectForScope(loaded, edit.scope);
        const created: MemoryEntry = {
          id: yield* newId(date),
          location: edit.scope,
          kind: edit.kind,
          status: "active",
          source: "user",
          text: edit.text,
          ...(edit.why === undefined ? {} : { why: edit.why }),
          created: date,
          updated: date,
        };
        yield* checkBudget(loaded, undefined, created);
        return yield* putEntry(loaded, undefined, created);
      }
      case "update": {
        const entry = yield* findEntry(loaded, edit.id);
        const inInbox = entry.location === "inbox";
        if (inInbox && edit.status !== undefined) {
          return yield* new MemoryError({ reason: "invalid" });
        }
        if (edit.scope !== undefined) yield* projectForScope(loaded, edit.scope);
        const optional = (key: "why" | "revisit" | "until") =>
          edit[key] === undefined
            ? entry[key] === undefined
              ? {}
              : { [key]: entry[key] }
            : edit[key] === null
              ? {}
              : { [key]: edit[key] };
        const { why: _why, revisit: _revisit, until: _until, ...base } = entry;
        const updated: MemoryEntry = {
          ...base,
          ...optional("why"),
          ...optional("revisit"),
          ...optional("until"),
          ...(edit.text === undefined ? {} : { text: edit.text }),
          ...(edit.kind === undefined ? {} : { kind: edit.kind }),
          ...(edit.status === undefined ? {} : { status: edit.status }),
          ...(edit.scope === undefined
            ? {}
            : inInbox
              ? { target: edit.scope }
              : { location: edit.scope }),
          updated: date,
        };
        yield* checkBudget(loaded, entry, updated);
        return yield* putEntry(loaded, entry, updated);
      }
      case "bindProject": {
        const existing = loaded.projects.find((project) => project.slug === edit.slug);
        if (existing !== undefined && existing.domain !== edit.domain) {
          return yield* new MemoryError({
            reason: "invalid",
            detail: `${existing.title} is a ${existing.domain} memory project.`,
          });
        }
        const add = (values: ReadonlyArray<string>, value: string | undefined) =>
          value === undefined || values.some((item) => item.toLowerCase() === value.toLowerCase())
            ? values
            : [...values, value];
        const project: MemoryProject = {
          slug: edit.slug,
          title: existing?.title ?? edit.title,
          domain: edit.domain,
          match: {
            repositories: add(existing?.match.repositories ?? [], edit.repository),
            titles: add(existing?.match.titles ?? [], edit.projectTitle),
          },
        };
        const projects =
          existing === undefined
            ? [...loaded.projects, project]
            : loaded.projects.map((item) => (item.slug === edit.slug ? project : item));
        const content = serializeProjects(projects);
        const validation = parseProjectsFile(content);
        if (validation._tag === "invalid")
          return yield* new MemoryError({ reason: "invalid", detail: validation.problem });
        return yield* writeFile(loaded.root, "projects.json", content);
      }
    }
  });

  const edit = Effect.fn("MemoryStore.edit")(function* (input: MemoryEditInput) {
    yield* writes.withPermits(1)(
      Effect.gen(function* () {
        const loaded = yield* load();
        if (loaded.problem !== undefined) {
          return yield* new MemoryError({ reason: "unavailable", detail: loaded.problem });
        }
        if (loaded.revision !== input.expectedRevision) {
          yield* changed;
          return yield* new MemoryError({ reason: "conflict" });
        }
        yield* applyEdit(loaded, input);
      }),
    );
    yield* changed;
    return yield* snapshot;
  }, Effect.mapError(storageError));

  const sessionGroups = (loaded: LoadedStore, query: MemorySessionQuery) => {
    const project = resolveMemoryProject(loaded.projects, query);
    return sessionEntries(loaded.entries, project, {
      machines: machineNames,
      providers: [
        query.provider,
        query.instance ?? "",
        ...(query.provider === "claudeAgent" ? ["claude"] : []),
      ],
    });
  };

  const instructionsFor = Effect.fn("MemoryStore.instructionsFor")(function* (
    query: MemorySessionQuery,
  ) {
    const loaded = yield* writes.withPermits(1)(load(query));
    if (loaded.problem !== undefined) return null;
    return memoryInstructionText({
      projects: loaded.projects,
      groups: sessionGroups(loaded, query),
    });
  });

  const search = Effect.fn("MemoryStore.search")(function* (input: {
    readonly session: MemorySessionQuery;
    readonly query: string;
    readonly limit: number;
  }) {
    const loaded = yield* writes.withPermits(1)(load(input.session));
    if (loaded.problem !== undefined) {
      return yield* new MemoryError({ reason: "unavailable", detail: loaded.problem });
    }
    const terms = input.query.toLowerCase().split(/\s+/).filter(Boolean);
    const candidates = sessionGroups(loaded, input.session).flatMap((group) =>
      group.entries.map((entry) => ({ entry, scope: group.scope })),
    );
    return candidates
      .map(({ entry, scope }) => {
        const haystack = `${entry.text} ${entry.why ?? ""}`.toLowerCase();
        return {
          entry,
          scope,
          score: terms.length === 0 ? 1 : terms.filter((term) => haystack.includes(term)).length,
        };
      })
      .filter((hit) => hit.score > 0)
      .sort((left, right) => right.score - left.score)
      .slice(0, input.limit)
      .map(({ entry, scope }) => ({
        id: entry.id,
        kind: entry.kind,
        scope: scopeLabel(scope, loaded.projects),
        text: entry.text,
        ...(entry.why === undefined ? {} : { why: entry.why }),
      }));
  }, Effect.mapError(storageError));

  const suggest = Effect.fn("MemoryStore.suggest")(function* (input: {
    readonly session: MemorySessionQuery;
    readonly text: string;
    readonly kind: MemoryKind;
    readonly why?: string;
    readonly projectWide: boolean;
    readonly sourceThread: ScopedThreadRef;
  }) {
    return yield* writes
      .withPermits(1)(
        Effect.gen(function* () {
          const loaded = yield* load();
          if (loaded.problem !== undefined) {
            return yield* new MemoryError({ reason: "unavailable", detail: loaded.problem });
          }
          const project = resolveMemoryProject(loaded.projects, input.session);
          const target: MemoryScope | undefined = project
            ? `${project.domain}/${input.projectWide ? "_all" : project.slug}`
            : undefined;
          const destination = target ? { target } : {};
          const normalizedText = input.text.trim().toLowerCase();
          const duplicate = loaded.entries.find(
            (entry) =>
              entry.text.trim().toLowerCase() === normalizedText &&
              (target
                ? entry.location === target || entry.target === target
                : entry.location === "inbox" &&
                  !entry.target &&
                  Equal.equals(entry.sourceThread, input.sourceThread)),
          );
          if (duplicate !== undefined) return { id: duplicate.id, ...destination };
          const date = yield* today;
          const suggestion: MemoryEntry = {
            id: yield* newId(date),
            location: "inbox",
            ...destination,
            kind: input.kind,
            status: "pending",
            source: "agent",
            sourceThread: input.sourceThread,
            text: input.text.trim(),
            ...(input.why === undefined ? {} : { why: input.why }),
            created: date,
            updated: date,
          };
          yield* putEntry(loaded, undefined, suggestion);
          return { id: suggestion.id, ...destination };
        }),
      )
      .pipe(Effect.tap(() => changed));
  }, Effect.mapError(storageError));

  const snapshots = yield* SubscriptionRef.changes(changes).pipe(
    Stream.merge(Stream.tick("30 seconds").pipe(Stream.drop(1))),
    Stream.mapEffect(() => snapshot),
    Stream.share({ capacity: 1, strategy: "sliding", replay: 1 }),
  );
  return MemoryStore.of({
    changes: (statusOnly) =>
      snapshots.pipe(
        Stream.map((value) => (statusOnly ? { ...value, projects: [], entries: [] } : value)),
        Stream.changesWith((a, b) =>
          statusOnly
            ? Equal.equals(a, b)
            : a.revision === b.revision &&
              a.storePath === b.storePath &&
              a.problem === b.problem &&
              a.sync?.blocked === b.sync?.blocked &&
              Equal.equals(a.invalid, b.invalid),
        ),
      ),
    snapshot,
    edit,
    instructionsFor,
    search,
    suggest,
  });
});

export const layer = Layer.effect(MemoryStore, make);
