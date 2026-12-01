import {
  EnvironmentId,
  ThreadId,
  SharedThreadGroupsSnapshot,
  WS_METHODS,
  AuthOrchestrationReadScope,
  type SharedThreadGroup,
  type SharedThreadGroupEdit,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { AsyncResult, Atom } from "effect/reactivity";
import type { EnvironmentRegistry } from "../connection/registry.ts";
import type { EnvironmentPresentation } from "../connection/presentation.ts";
import { subscribeDynamicWithSession } from "../rpc/client.ts";
import { createEnvironmentRpcCommand, createEnvironmentSubscriptionAtomFamily } from "./runtime.ts";
import { createEnvironmentSessionAtoms, sessionDeniesScope } from "./session.ts";
import { createCommandPermissions } from "./commandPermissions.ts";
import { persistQuery } from "./queryPersistence.ts";

export interface LocalThreadGroup {
  readonly id: string;
  readonly title: string;
  readonly titleEdited?: boolean;
  readonly members: ReadonlyArray<string>;
  readonly collapsed: boolean;
}

export function toSharedThreadGroup(group: LocalThreadGroup): SharedThreadGroup {
  return {
    id: group.id,
    title: group.title,
    titleEdited: group.titleEdited ?? true,
    members: group.members.flatMap((key) => {
      const separator = key.indexOf(":");
      return separator < 1
        ? []
        : [
            {
              environmentId: EnvironmentId.make(key.slice(0, separator)),
              threadId: ThreadId.make(key.slice(separator + 1)),
            },
          ];
    }),
  };
}

export function sharedThreadGroupEdits(
  before: ReadonlyArray<LocalThreadGroup>,
  after: ReadonlyArray<LocalThreadGroup>,
): SharedThreadGroupEdit[] {
  const edits: SharedThreadGroupEdit[] = [];
  for (const group of before)
    if (!after.some((next) => next.id === group.id)) edits.push({ type: "delete", id: group.id });
  for (const group of after) {
    const shared = toSharedThreadGroup(group);
    const previous = before.find((candidate) => candidate.id === group.id);
    if (!previous || JSON.stringify(toSharedThreadGroup(previous)) !== JSON.stringify(shared))
      edits.push({ type: "put", group: shared });
  }
  if (before.map((group) => group.id).join("\n") !== after.map((group) => group.id).join("\n"))
    edits.push({ type: "order", ids: after.map((group) => group.id) });
  return edits;
}

function resolveSharedGroupsAuthority(
  presentations: ReadonlyMap<EnvironmentId, EnvironmentPresentation>,
) {
  const declared = new Set(
    [...presentations.values()].flatMap(
      (entry) => entry.serverConfig?.settings.threadGroupsAuthorityEnvironmentId ?? [],
    ),
  );
  return {
    environmentId: declared.size === 1 ? [...declared][0]! : null,
    conflict: declared.size > 1,
  };
}

export function createSharedThreadGroupsState<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
  presentationsAtom: Atom.Atom<ReadonlyMap<EnvironmentId, EnvironmentPresentation>>,
) {
  const cache = persistQuery(SharedThreadGroupsSnapshot);
  const key = "shared-thread-groups:v1";
  const latest = Atom.family((_id: EnvironmentId) =>
    Atom.make<SharedThreadGroupsSnapshot | null>(null).pipe(Atom.keepAlive),
  );
  const stored = Atom.family((id: EnvironmentId) => runtime.atom(cache.load(id, key)));
  const live = createEnvironmentSubscriptionAtomFamily(runtime, {
    label: "shared-thread-groups",
    subscribe: (input: { readonly authorityId: EnvironmentId }) =>
      subscribeDynamicWithSession(WS_METHODS.sharedThreadGroupsSubscribe, () =>
        Effect.succeed({}),
      ).pipe(Stream.tap(([, snapshot]) => cache.save(input.authorityId, key, snapshot))),
  });
  const edit = createEnvironmentRpcCommand(runtime, {
    label: "shared-thread-groups:edit",
    tag: WS_METHODS.sharedThreadGroupsEdit,
    onSettled: ({ environmentId }, registry) =>
      Effect.sync(() =>
        registry.refresh(live({ environmentId, input: { authorityId: environmentId } })),
      ),
    onSuccess: ({ environmentId }, registry, snapshot) => {
      registry.set(latest(environmentId), snapshot);
      return cache.save(environmentId, key, snapshot);
    },
  });
  const importGroups = createEnvironmentRpcCommand(runtime, {
    label: "shared-thread-groups:import",
    tag: WS_METHODS.sharedThreadGroupsImport,
    onSuccess: ({ environmentId }, registry, result) => {
      registry.set(latest(environmentId), result.snapshot);
      return cache.save(environmentId, key, result.snapshot);
    },
  });
  const sessions = createEnvironmentSessionAtoms(runtime);
  const readPermission = createCommandPermissions(runtime, WS_METHODS.sharedThreadGroupsSubscribe);
  const stateAtom = Atom.make((get) => {
    const presentations = get(presentationsAtom);
    const authority = resolveSharedGroupsAuthority(presentations);
    const id = authority.environmentId;
    if (id === null)
      return {
        authorityId: null,
        snapshot: null,
        editable: false,
        error: authority.conflict ? "authority-conflict" : "not-configured",
      };
    const presentation = presentations.get(id);
    const canRead = get(readPermission.permissionAtom(id));
    if (
      !presentation ||
      sessionDeniesScope(get(sessions.sessionStateAtom(id)), AuthOrchestrationReadScope)
    )
      return { authorityId: id, snapshot: null, editable: false, error: "permission" };
    const connected = presentation?.connection.phase === "connected";
    const capable = presentation.serverConfig?.environment.capabilities.sharedThreadGroups === true;
    const result =
      canRead && capable
        ? get(live({ environmentId: id, input: { authorityId: id } }))
        : AsyncResult.initial<
            readonly [import("../rpc/session.ts").RpcSession, SharedThreadGroupsSnapshot]
          >();
    const received = AsyncResult.getOrElse(result, () => null);
    const current = received?.[1] ?? null;
    const transport = AsyncResult.getOrElse(get(sessions.transportSessionAtom(id)), () =>
      Option.none(),
    );
    const fresh =
      received !== null && Option.exists(transport, (session) => session === received[0]);
    const previous = get(latest(id));
    if (connected && current && (!previous || current.revision > previous.revision))
      get.set(latest(id), current);
    const persisted = AsyncResult.getOrElse(get(stored(id)), () =>
      Option.none<SharedThreadGroupsSnapshot>(),
    );
    const candidates = [connected ? current : null, previous, Option.getOrNull(persisted)].filter(
      (value): value is SharedThreadGroupsSnapshot => value !== null,
    );
    const snapshot = candidates.reduce<SharedThreadGroupsSnapshot | null>(
      (best, value) => (!best || value.revision > best.revision ? value : best),
      null,
    );
    const editable =
      connected && capable && result._tag === "Success" && fresh && get(edit.permissionAtom(id));
    return { authorityId: id, snapshot, editable, error: editable ? null : "read-only" };
  });
  return { stateAtom, edit, importGroups };
}
