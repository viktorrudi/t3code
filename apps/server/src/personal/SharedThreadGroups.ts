import {
  SharedThreadGroup,
  SharedThreadGroupsSnapshot,
  SharedThreadGroupsError,
  type SharedThreadGroupsEditInput,
  type SharedThreadGroupsImportInput,
  type SharedThreadGroupsImportResult,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as SqlClient from "effect/sql/SqlClient";
import * as ServerSettings from "../serverSettings.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";

export class SharedThreadGroups extends Context.Service<
  SharedThreadGroups,
  {
    readonly changes: Stream.Stream<SharedThreadGroupsSnapshot, SharedThreadGroupsError>;
    readonly edit: (
      input: SharedThreadGroupsEditInput,
    ) => Effect.Effect<SharedThreadGroupsSnapshot, SharedThreadGroupsError>;
    readonly importGroups: (
      input: SharedThreadGroupsImportInput,
    ) => Effect.Effect<SharedThreadGroupsImportResult, SharedThreadGroupsError>;
  }
>()("t3/personal/SharedThreadGroups") {}

const validateSnapshot = Schema.decodeEffect(SharedThreadGroupsSnapshot);
export const clientError = (error: SharedThreadGroupsError) =>
  new SharedThreadGroupsError({ reason: error.reason });
const isGroupsError = Schema.is(SharedThreadGroupsError);
const encodeGroups = Schema.encodeEffect(Schema.fromJsonString(Schema.Array(SharedThreadGroup)));
const encodeConflicts = Schema.encodeEffect(Schema.fromJsonString(Schema.Array(Schema.String)));
const decodeGroups = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Array(SharedThreadGroup)),
);
const encodeGroupIds = Schema.encodeEffect(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.String)),
);
const decodeGroupIds = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.String)),
);
const decodeConflicts = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Array(Schema.String)),
);
const memberKey = (member: SharedThreadGroup["members"][number]) =>
  JSON.stringify([member.environmentId, member.threadId]);
const sameMembers = (left: SharedThreadGroup, right: SharedThreadGroup) => {
  const keys = new Set(left.members.map(memberKey));
  return (
    keys.size === right.members.length &&
    right.members.every((member) => keys.has(memberKey(member)))
  );
};

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const settings = yield* ServerSettings.ServerSettingsService;
  const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
  const environmentId = yield* identity.getEnvironmentId;
  const writes = yield* Semaphore.make(1);
  const revision = yield* SubscriptionRef.make(0);
  const authority = Effect.fn("SharedThreadGroups.authority")(
    function* () {
      const current = yield* settings.getSettings;
      if (current.threadGroupsAuthorityEnvironmentId !== environmentId) {
        return yield* new SharedThreadGroupsError({ reason: "unavailable" });
      }
    },
    Effect.mapError((cause) =>
      isGroupsError(cause) ? cause : new SharedThreadGroupsError({ reason: "storage", cause }),
    ),
  );
  const read = Effect.fn("SharedThreadGroups.read")(
    function* () {
      const rows = yield* sql<{
        revision: number;
        groups_json: string;
      }>`SELECT revision, groups_json FROM shared_thread_groups WHERE id = 1`;
      const row = rows[0];
      if (!row) return yield* new SharedThreadGroupsError({ reason: "storage" });
      return { revision: row.revision, groups: yield* decodeGroups(row.groups_json) };
    },
    Effect.mapError((cause) =>
      isGroupsError(cause) ? cause : new SharedThreadGroupsError({ reason: "storage", cause }),
    ),
  );
  const save = Effect.fn("SharedThreadGroups.save")(function* (
    snapshot: SharedThreadGroupsSnapshot,
  ) {
    const encoded = yield* encodeGroups(snapshot.groups);
    yield* sql`UPDATE shared_thread_groups SET revision = ${snapshot.revision}, groups_json = ${encoded} WHERE id = 1`;
  });
  const edit = Effect.fn("SharedThreadGroups.edit")(
    function* (input: SharedThreadGroupsEditInput) {
      yield* authority();
      const next = yield* writes.withPermit(
        sql.withTransaction(
          Effect.gen(function* () {
            const current = yield* read();
            if (current.revision !== input.expectedRevision)
              return yield* new SharedThreadGroupsError({ reason: "conflict" });
            let groups = [...current.groups];
            for (const edit of input.edits) {
              switch (edit.type) {
                case "put": {
                  const index = groups.findIndex((group) => group.id === edit.group.id);
                  if (index < 0) groups.push(edit.group);
                  else groups[index] = edit.group;
                  break;
                }
                case "delete":
                  groups = groups.filter((group) => group.id !== edit.id);
                  break;
                case "order": {
                  const positions = new Map(edit.ids.map((id, index) => [id, index]));
                  groups.sort(
                    (left, right) =>
                      (positions.get(left.id) ?? edit.ids.length) -
                      (positions.get(right.id) ?? edit.ids.length),
                  );
                }
              }
            }
            const ids = new Set<string>();
            const members = new Set<string>();
            for (const group of groups) {
              if (ids.has(group.id))
                return yield* new SharedThreadGroupsError({ reason: "invalid" });
              ids.add(group.id);
              for (const member of group.members) {
                const key = memberKey(member);
                if (members.has(key))
                  return yield* new SharedThreadGroupsError({ reason: "invalid" });
                members.add(key);
              }
            }
            const next = { revision: current.revision + 1, groups };
            yield* validateSnapshot(next).pipe(
              Effect.mapError(() => new SharedThreadGroupsError({ reason: "invalid" })),
            );
            yield* save(next);
            return next;
          }),
        ),
      );
      yield* SubscriptionRef.set(revision, next.revision);
      return next;
    },
    Effect.mapError((cause) =>
      isGroupsError(cause) ? cause : new SharedThreadGroupsError({ reason: "storage", cause }),
    ),
  );
  const importGroups = Effect.fn("SharedThreadGroups.importGroups")(
    function* (input: SharedThreadGroupsImportInput) {
      yield* authority();
      const result = yield* writes.withPermit(
        sql.withTransaction(
          Effect.gen(function* () {
            const current = yield* read();
            const receipt = yield* sql<{
              conflicts_json: string;
              group_ids_json: string;
            }>`SELECT conflicts_json, group_ids_json FROM shared_thread_group_imports WHERE source_id = ${input.sourceId}`;
            if (receipt[0])
              return {
                snapshot: current,
                conflicts: yield* decodeConflicts(receipt[0].conflicts_json),
                groupIds: yield* decodeGroupIds(receipt[0].group_ids_json),
              };
            const groups = [...current.groups];
            const occupied = new Set(groups.flatMap((group) => group.members.map(memberKey)));
            const conflicts: string[] = [];
            const groupIds: Record<string, string> = {};
            for (const incoming of input.groups) {
              const duplicate = groups.find((group) => sameMembers(group, incoming));
              if (duplicate) {
                groupIds[incoming.id] = duplicate.id;
                continue;
              }
              if (groups.some((group) => group.id === incoming.id)) {
                conflicts.push(incoming.id);
                continue;
              }
              const members = [
                ...new Map(
                  incoming.members
                    .filter((member) => !occupied.has(memberKey(member)))
                    .map((member) => [memberKey(member), member]),
                ).values(),
              ];
              if (members.length !== incoming.members.length) conflicts.push(incoming.id);
              if (members.length === 0) continue;
              for (const member of members) occupied.add(memberKey(member));
              groupIds[incoming.id] = incoming.id;
              groups.push({ ...incoming, members });
            }
            const snapshot = { revision: current.revision + 1, groups };
            yield* validateSnapshot(snapshot).pipe(
              Effect.mapError(() => new SharedThreadGroupsError({ reason: "invalid" })),
            );
            yield* save(snapshot);
            const encodedConflicts = yield* encodeConflicts(conflicts);
            const encodedGroupIds = yield* encodeGroupIds(groupIds);
            yield* sql`INSERT INTO shared_thread_group_imports (source_id, conflicts_json, group_ids_json) VALUES (${input.sourceId}, ${encodedConflicts}, ${encodedGroupIds})`;
            return { snapshot, conflicts, groupIds };
          }),
        ),
      );
      yield* SubscriptionRef.set(revision, result.snapshot.revision);
      return result;
    },
    Effect.mapError((cause) =>
      isGroupsError(cause) ? cause : new SharedThreadGroupsError({ reason: "storage", cause }),
    ),
  );
  const changes = SubscriptionRef.changes(revision).pipe(
    Stream.mapEffect(() => authority().pipe(Effect.andThen(read()))),
  );
  return SharedThreadGroups.of({ edit, importGroups, changes });
});
export const layer = Layer.effect(SharedThreadGroups, make);
