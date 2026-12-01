import { randomUUID } from "../../lib/utils";
import { useGT, msg } from "gt-react";
import { m } from "../../i18n/messages";
import { useAtomValue } from "@effect/atom-react";
import { useEffect } from "react";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import { SharedThreadGroupsError } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import type { SharedThreadGroupsSnapshot } from "@t3tools/contracts";
import {
  createSharedThreadGroupsState,
  sharedThreadGroupEdits,
  toSharedThreadGroup,
} from "@t3tools/client-runtime/state/shared-thread-groups";
import { environmentPresentations } from "../../state/presentation";
import { toastManager } from "../ui/toast";
import { WS_METHODS } from "@t3tools/contracts";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import { createEnvironmentRpcCommand, runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";

import { connectionAtomRuntime } from "../../connection/runtime";
import {
  useLocalStorage,
  writeLocalStorageValue,
  readLocalStorageValue,
} from "../../hooks/useLocalStorage";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { readEnvironmentScope } from "../../state/session";
import { groupTitleRequest, SidebarThreadGroups, updateGroup } from "./sidebarThreadGroups.logic";

const STORAGE_KEY = "t3code:sidebar:thread-groups:v1";
const COLLAPSE_KEY = "t3code:sidebar:thread-group-collapse:v1";
const IMPORT_KEY = "t3code:sidebar:thread-group-import:v1";
const isSharedGroupsError = Schema.is(SharedThreadGroupsError);
const NO_GROUPS: SidebarThreadGroups = [];
const CollapsedGroups = Schema.Record(Schema.String, Schema.Boolean);
const ImportState = Schema.Struct({
  sourceId: Schema.String,
  completed: Schema.Boolean,
  conflicts: Schema.Array(Schema.String),
});
const importsInFlight = new Set<string>();
const NO_IMPORT = { sourceId: "", completed: false, conflicts: [] as string[] };
const shared = createSharedThreadGroupsState(
  connectionAtomRuntime,
  environmentPresentations.presentationsAtom,
);

function localGroups(
  snapshot: SharedThreadGroupsSnapshot | null,
  collapsed: Readonly<Record<string, boolean>>,
): SidebarThreadGroups {
  return (
    snapshot?.groups.map((group) => ({
      ...group,
      collapsed: collapsed[group.id] ?? false,
      members: group.members.map((ref) => `${ref.environmentId}:${ref.threadId}`),
    })) ?? NO_GROUPS
  );
}

export function useSidebarThreadGroups(): SidebarThreadGroups {
  const state = useAtomValue(shared.stateAtom);
  const [collapsed] = useLocalStorage(COLLAPSE_KEY, {}, CollapsedGroups);
  const [legacy] = useLocalStorage(STORAGE_KEY, NO_GROUPS, SidebarThreadGroups);
  const [migration, setMigration] = useLocalStorage(IMPORT_KEY, NO_IMPORT, ImportState);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- imports the browser's backed-up groups once the authority grants editing
  useEffect(() => {
    if (!state.editable || !state.authorityId || migration.completed || legacy.length === 0) return;
    if (!migration.sourceId) {
      setMigration({ ...migration, sourceId: randomUUID() });
      return;
    }
    if (importsInFlight.has(migration.sourceId)) return;
    importsInFlight.add(migration.sourceId);
    void runAtomCommand(appAtomRegistry, shared.importGroups, {
      environmentId: state.authorityId,
      input: { sourceId: migration.sourceId, groups: legacy.map(toSharedThreadGroup) },
    })
      .then((result) => {
        if (result._tag === "Success") {
          setMigration({ ...migration, completed: true, conflicts: [...result.value.conflicts] });
          writeLocalStorageValue(
            COLLAPSE_KEY,
            (current) => ({
              ...Object.fromEntries(
                legacy.map((group) => [
                  result.value.groupIds[group.id] ?? group.id,
                  group.collapsed,
                ]),
              ),
              ...current,
            }),
            {},
            CollapsedGroups,
          );
        }
      })
      .finally(() => importsInFlight.delete(migration.sourceId));
  }, [state.editable, state.authorityId, migration, legacy, setMigration]);
  return localGroups(state.snapshot, collapsed);
}

export function useSharedThreadGroupsEditable() {
  return useAtomValue(shared.stateAtom, (state) => state.editable);
}

export function useSharedThreadGroupsNotice() {
  const gt = useGT();
  const state = useAtomValue(shared.stateAtom);
  const [migration] = useLocalStorage(IMPORT_KEY, NO_IMPORT, ImportState);
  if (migration.conflicts.length > 0)
    return gt(
      "Some local groups could not be fully imported. The originals are preserved on this device.",
    );
  switch (state.error) {
    case "authority-conflict":
      return gt("Shared groups environments disagree about their authority.");
    case "not-configured":
      return gt("Shared groups environment is not configured.");
    case "permission":
      return gt("Connect to the shared groups environment with permission to read chats.");
    case "read-only":
      return gt("Shared groups are read-only until their environment reconnects.");
    default:
      return null;
  }
}

export function updateSidebarThreadGroups(
  update: (groups: SidebarThreadGroups) => SidebarThreadGroups,
): void {
  const state = appAtomRegistry.get(shared.stateAtom);
  const collapsed = readLocalStorageValue(COLLAPSE_KEY, {}, CollapsedGroups);
  const before = localGroups(state.snapshot, collapsed);
  const after = update(before);
  writeLocalStorageValue(
    COLLAPSE_KEY,
    (current) => ({
      ...current,
      ...Object.fromEntries(after.map((group) => [group.id, group.collapsed])),
    }),
    {},
    CollapsedGroups,
  );
  const edits = sharedThreadGroupEdits(before, after);
  if (edits.length === 0) return;
  if (!state.editable || !state.authorityId || !state.snapshot) {
    toastManager.add({
      type: "warning",
      title: m(msg("Shared groups are read-only")),
      description: m(msg("Connect to the shared groups environment to edit groups.")),
    });
    return;
  }
  void runAtomCommand(appAtomRegistry, shared.edit, {
    environmentId: state.authorityId,
    input: { expectedRevision: state.snapshot.revision, edits },
  }).then((result) => {
    if (result._tag !== "Failure") return;
    const error = Option.getOrNull(Cause.findErrorOption(result.cause));
    toastManager.add({
      type: "warning",
      title: m(msg("Group change not saved")),
      description:
        isSharedGroupsError(error) && error.reason === "conflict"
          ? m(
              msg(
                "Shared groups changed on another device. The latest groups are loading; try your change again.",
              ),
            )
          : m(
              msg(
                "The shared groups environment could not save this change. Reconnect and try again.",
              ),
            ),
    });
  });
}

const generateGroupTitle = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:thread-groups:generate-title",
  tag: WS_METHODS.threadGroupsGenerateTitle,
});

// Only the latest request for a group may land; membership can change while one runs.
const titleRequests = new Map<string, symbol>();

/** Names the group from its members' titles unless the user named it. */
export async function generateSidebarThreadGroupTitle(
  groupId: string,
  members: ReadonlyArray<EnvironmentThreadShell>,
): Promise<void> {
  const request = groupTitleRequest(members);
  if (
    request === null ||
    !readEnvironmentScope(request.environmentId, AuthOrchestrationOperateScope)
  )
    return;
  const token = Symbol(groupId);
  titleRequests.set(groupId, token);
  const result = await runAtomCommand(
    appAtomRegistry,
    generateGroupTitle,
    {
      environmentId: request.environmentId,
      input: { projectId: request.projectId, threadTitles: request.threadTitles },
    },
    { reportFailure: false, reportDefect: false },
  );
  if (titleRequests.get(groupId) !== token) return;
  titleRequests.delete(groupId);
  if (result._tag === "Failure") return;
  const title = result.value.title.trim();
  updateSidebarThreadGroups((groups) =>
    groups.some((group) => group.id === groupId && !group.titleEdited)
      ? updateGroup(groups, groupId, { title })
      : groups,
  );
}
