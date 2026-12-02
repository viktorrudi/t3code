import {
  ThreadId,
  ThreadTicketDeploy,
  ScopedThreadRef,
  type JiraTicketWork,
  type OrchestrationV2ThreadShell,
} from "@t3tools/contracts";
import * as SqlClient from "effect/sql/SqlClient";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { visibleThreadPullRequests } from "@t3tools/shared/threadPullRequests";

import { deliveryEvidence } from "./deliveryEvidence.ts";

import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import { listLinkedIssueThreads } from "../issue/linkedThreads.ts";
import { JIRA_HOST, JIRA_TRACKER, jiraProject, jiraScopes, ticketRoot } from "./SensoneoJira.ts";

const parseBadges = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);
const parseBadge = Schema.decodeUnknownOption(ThreadTicketDeploy);

export function httpsBrowserUrl(value: string | null | undefined) {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && url.href.length <= 2_000
      ? url.href
      : undefined;
  } catch {
    return undefined;
  }
}

function metadata(notes: string) {
  const block = notes.split(/^##\s/mu, 1)[0] ?? "";
  const release = /^- Release:\s+`?(?:release\/returo-uat-|drsi-release-)([\d.]+)`?/mu.exec(
    block,
  )?.[1];
  const pullRequests = [
    ...block.matchAll(/^- PR:\s+`?<?(https:\/\/[^\s`>]+)(?:>|\x60)?/gmu),
  ].flatMap((match) => {
    const url = httpsBrowserUrl(match[1]);
    if (url === undefined) return [];
    const number = /\/(?:pullrequest|pull|pulls|merge_requests)\/(\d+)(?:\/|$)/u.exec(
      new URL(url).pathname,
    )?.[1];
    return [{ url, ...(number === undefined ? {} : { number: Number(number) }) }];
  });
  return { release, pullRequests };
}

export const eligibleJiraThread = Effect.fn("JiraTicketWork.eligibleThread")(function* (
  threadId: ThreadId,
  key: string,
) {
  const scope = jiraProject(key);
  if (scope === undefined) return null;
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const projects = yield* ProjectService.ProjectService;
  const thread = yield* orchestrator.getThreadShell(threadId);
  if (thread === null) return null;
  const project = yield* projects.getShell(thread.projectId);
  return Option.isSome(project) &&
    (yield* jiraScopes(project.value)).some((candidate) => candidate === scope)
    ? thread
    : null;
});

const parseTracking = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      threads: Schema.Array(ThreadId),
      unlinked: Schema.optional(Schema.Array(ThreadId)),
      targetEnv: Schema.optional(Schema.String),
      refs: Schema.optional(Schema.Unknown),
      unlinkedRefs: Schema.optional(Schema.Unknown),
    }),
  ),
);

const parseRef = Schema.decodeUnknownOption(ScopedThreadRef);

function trackingRefs(value: unknown) {
  return Array.isArray(value) ? value.flatMap((entry) => Option.toArray(parseRef(entry))) : [];
}

export const linkedJiraThreads = Effect.fn("JiraTicketWork.linkedThreads")(function* (
  key: string,
  nativeIds?: readonly ThreadId[],
) {
  const scope = jiraProject(key);
  if (scope === undefined) return [];
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const environment = yield* ServerEnvironment.ServerEnvironmentIdentity;
  const environmentId = yield* environment.getEnvironmentId;
  const raw = yield* fs
    .readFileString(path.join(ticketRoot(), ".my-docs", key, "tracking.json"))
    .pipe(Effect.orElseSucceed(() => ""));
  const tracking = parseTracking(raw);
  const native =
    nativeIds === undefined
      ? yield* listLinkedIssueThreads({
          tracker: JIRA_TRACKER,
          host: JIRA_HOST,
          scope,
          key,
        })
      : { threads: nativeIds.map((id) => ({ id })) };
  const local = Option.getOrElse(tracking, () => ({
    threads: [],
    unlinked: [],
    refs: [],
    unlinkedRefs: [],
  }));
  const refs = trackingRefs(local.refs);
  const unlinkedRefs = trackingRefs(local.unlinkedRefs);
  const scoped = new Set([...refs, ...unlinkedRefs].map((ref) => ref.threadId));
  // Writers mirror own links into `threads`; a ref without its mirror disagrees and stays unlinked.
  const legacyLinked = new Set(local.threads);
  const own = refs.filter(
    (ref) => ref.environmentId === environmentId && legacyLinked.has(ref.threadId),
  );
  const excluded = new Set([
    ...(local.unlinked ?? []),
    ...unlinkedRefs.filter((ref) => ref.environmentId === environmentId).map((ref) => ref.threadId),
  ]);
  const threads = yield* Effect.forEach(
    new Set(
      [
        ...local.threads.filter((id) => !scoped.has(id)),
        ...own.map((ref) => ref.threadId),
        ...native.threads.map((thread) => thread.id),
      ].filter((id) => !excluded.has(id)),
    ),
    (id) => eligibleJiraThread(id, key),
    { concurrency: 4 },
  );
  return threads.filter((thread) => thread !== null);
});

export function linkedPullRequests(threads: readonly OrchestrationV2ThreadShell[]) {
  const pullRequests = threads.flatMap((thread) =>
    visibleThreadPullRequests(thread.pullRequests ?? []).flatMap((pr) => {
      const url = httpsBrowserUrl(pr.url);
      return url === undefined
        ? []
        : [
            {
              url,
              number: pr.number,
              ...(pr.snapshot
                ? {
                    state: pr.snapshot.isDraft ? ("draft" as const) : pr.snapshot.state,
                    observedAt: pr.snapshot.syncedAt,
                  }
                : {}),
              ...(pr.snapshot?.title ? { title: pr.snapshot.title.slice(0, 500) } : {}),
            },
          ];
    }),
  );
  return [...new Map(pullRequests.map((pr) => [pr.url, pr])).values()];
}

export const loadTicketWork = Effect.fn("JiraTicketWork.load")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const now = yield* Clock.currentTimeMillis;
  const sql = yield* SqlClient.SqlClient;
  const nativeRows = yield* sql<{
    id: ThreadId;
    key: string;
    scope: string;
  }>`SELECT t.thread_id AS id, json_extract(link.value, '$.key') AS key, json_extract(link.value, '$.scope') AS scope FROM orchestration_v2_projection_threads AS t JOIN json_each(t.payload_json, '$.issues') AS link WHERE t.deleted_at IS NULL AND json_extract(t.payload_json, '$.lineage.sideChat') IS NOT 1 AND json_extract(link.value, '$.tracker') = 'jira' AND lower(json_extract(link.value, '$.host')) = ${JIRA_HOST}`.pipe(
    NodeSqliteClient.readOnly,
    Effect.orElseSucceed(() => []),
  );
  const nativeByKey = new Map<string, ThreadId[]>();
  for (const row of nativeRows.filter(
    (row) => typeof row.scope === "string" && jiraProject(row.key) === row.scope.toUpperCase(),
  ))
    nativeByKey.set(row.key, [...(nativeByKey.get(row.key) ?? []), row.id]);
  const path = yield* Path.Path;
  const docs = path.join(ticketRoot(), ".my-docs");
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const refs = yield* spawner
    .string(
      ChildProcess.make("git", ["show-ref"], {
        cwd: path.join(ticketRoot(), "frontend"),
        stdin: "ignore",
      }),
    )
    .pipe(
      Effect.timeout("5 seconds"),
      Effect.orElseSucceed(() => ""),
    );
  const tips = Object.fromEntries(
    refs
      .trim()
      .split("\n")
      .flatMap((line) => {
        const [sha, ref] = line.split(" ");
        return sha && ref ? [[ref, sha]] : [];
      }),
  );
  const raw = yield* fs
    .readFileString(path.join(docs, "_deploys", "ticket-badges.json"))
    .pipe(Effect.orElseSucceed(() => ""));
  const cacheStat = yield* fs.stat(path.join(docs, "_deploys", "cache.json")).pipe(Effect.option);
  const sourceAlive =
    Option.isSome(cacheStat) &&
    Option.isSome(cacheStat.value.mtime) &&
    now - cacheStat.value.mtime.value.getTime() < 5 * 60_000;
  const knownKeys = yield* fs.readDirectory(docs).pipe(Effect.orElseSucceed(() => []));
  const assignments = yield* Effect.forEach(
    knownKeys.filter((key) => /^(RET|DRSI)-\d+$/u.test(key)),
    (key) =>
      fs.readFileString(path.join(docs, key, "notes.md")).pipe(
        Effect.map((notes) => ({ project: key.split("-")[0], release: metadata(notes).release })),
        Effect.orElseSucceed(() => ({ project: undefined, release: undefined })),
      ),
    { concurrency: 8 },
  );
  const evidence = yield* Effect.forEach(
    ["status", "cache", "targets"],
    (name) =>
      fs.readFileString(path.join(docs, "_deploys", `${name}.json`)).pipe(
        Effect.map((raw) => {
          try {
            return JSON.parse(raw) as unknown;
          } catch {
            return {};
          }
        }),
        Effect.orElseSucceed(() => ({})),
      ),
    { concurrency: 3 },
  );
  const parsed = parseBadges(raw);
  const badges = Option.isSome(parsed) ? parsed.value : {};

  return Effect.fn("JiraTicketWork.read")(function* (
    key: string,
    fixVersions: ReadonlyArray<string>,
  ) {
    const [notes, threads] = yield* Effect.all(
      [
        fs.readFileString(path.join(docs, key, "notes.md")).pipe(Effect.orElseSucceed(() => "")),
        linkedJiraThreads(key, nativeByKey.get(key) ?? []).pipe(Effect.orElseSucceed(() => [])),
      ],
      { concurrency: 2 },
    );
    const registered = yield* fs
      .exists(path.join(docs, key, "notes.md"))
      .pipe(Effect.orElseSucceed(() => false));
    const trackingRaw = yield* fs
      .readFileString(path.join(docs, key, "tracking.json"))
      .pipe(Effect.orElseSucceed(() => ""));
    const tracking = Option.getOrUndefined(parseTracking(trackingRaw));
    const local = metadata(notes);
    const parsedBadge = parseBadge(badges[key]);
    const badge = Option.isSome(parsedBadge) ? parsedBadge.value : undefined;
    const release = local.release ?? badge?.target?.release ?? null;
    const deployUrl = httpsBrowserUrl(badge?.url);
    const deploy = badge ? { ...badge, url: deployUrl } : undefined;
    return {
      registered,
      delivery: deliveryEvidence(
        key,
        release,
        evidence[0],
        evidence[1],
        evidence[2],
        tips,
        now,
        sourceAlive,
        assignments
          .filter((a) => a.project === key.split("-")[0])
          .flatMap((a) => (a.release ? [a.release] : [])),
        tracking?.targetEnv,
      ),
      chats: threads.map((thread) => ({ id: thread.id, title: thread.title })),
      release,
      fixVersions,
      linkedChatCount: threads.length,
      pullRequests: [
        ...new Map(
          [...local.pullRequests, ...linkedPullRequests(threads)].map((pr) => [pr.url, pr]),
        ).values(),
      ],
      ...(deploy === undefined ? {} : { deploy }),
    } satisfies JiraTicketWork;
  });
});
