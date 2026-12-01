import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { SharedThreadGroupsError } from "@t3tools/contracts";
import { useEffect } from "react";
import {
  createSharedThreadGroupsState,
  sharedThreadGroupEdits,
  toSharedThreadGroup,
} from "@t3tools/client-runtime/state/shared-thread-groups";
import { environmentPresentations } from "../../state/presentation";
import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { AsyncResult } from "effect/reactivity";
import { randomUUID } from "expo-crypto";
import { useGT } from "gt-react-native";

import * as Dialog from "../../components/ui/Dialog";
import type { ThreadGroup } from "../../persistence/mobile-preferences";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import { connectionAtomRuntime } from "../../connection/runtime";
import { moveThreadToGroup } from "./threadGroups";

const shared = createSharedThreadGroupsState(
  connectionAtomRuntime,
  environmentPresentations.presentationsAtom,
);

const importsInFlight = new Set<string>();
const isSharedGroupsError = Schema.is(SharedThreadGroupsError);
const EMPTY_GROUPS: ReadonlyArray<ThreadGroup> = [];

export function useThreadGroups() {
  const gt = useGT();
  const result = useAtomValue(mobilePreferencesAtom);
  const save = useAtomCommand(saveMobilePreferences);
  const state = useAtomValue(shared.stateAtom);
  const edit = useAtomCommand(shared.edit);
  const importGroups = useAtomCommand(shared.importGroups);
  const preferences = AsyncResult.isSuccess(result) ? result.value : undefined;
  const loaded = state.snapshot !== null;
  const groups =
    state.snapshot?.groups.map((group) => ({
      ...group,
      members: group.members.map((ref) => `${ref.environmentId}:${ref.threadId}`),
      collapsed: preferences?.threadGroupCollapsedById?.[group.id] ?? false,
    })) ?? EMPTY_GROUPS;
  const legacy = preferences?.threadGroups ?? EMPTY_GROUPS;
  const migration = preferences?.sharedGroupsMigration;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- imports backed-up device groups once the shared authority grants editing
  useEffect(() => {
    if (
      !state.editable ||
      !state.authorityId ||
      !preferences ||
      migration?.completed ||
      legacy.length === 0
    )
      return;
    if (!migration) {
      void save({
        sharedGroupsMigration: { sourceId: randomUUID(), completed: false, conflicts: [] },
      });
      return;
    }
    if (importsInFlight.has(migration.sourceId)) return;
    importsInFlight.add(migration.sourceId);
    void importGroups({
      environmentId: state.authorityId,
      input: { sourceId: migration.sourceId, groups: legacy.map(toSharedThreadGroup) },
    })
      .then((result) => {
        if (result._tag === "Success")
          void save({
            sharedGroupsMigration: {
              ...migration,
              completed: true,
              conflicts: result.value.conflicts,
            },
            threadGroupCollapsedById: {
              ...Object.fromEntries(
                legacy.map((group) => [
                  result.value.groupIds[group.id] ?? group.id,
                  group.collapsed,
                ]),
              ),
              ...preferences.threadGroupCollapsedById,
            },
          });
      })
      .finally(() => importsInFlight.delete(migration.sourceId));
  }, [state.editable, state.authorityId, preferences, migration, legacy, importGroups, save]);
  const update = (change: (previous: ReadonlyArray<ThreadGroup>) => ReadonlyArray<ThreadGroup>) => {
    if (!loaded) return;
    const next = change(groups);
    void save({
      threadGroupCollapsedById: {
        ...preferences?.threadGroupCollapsedById,
        ...Object.fromEntries(next.map((group) => [group.id, group.collapsed])),
      },
    });
    const edits = sharedThreadGroupEdits(groups, next);
    if (edits.length === 0) return;
    if (!state.editable || !state.authorityId || !state.snapshot) {
      Dialog.alert(
        gt("Shared groups are read-only"),
        gt("Connect to the shared groups environment to edit groups."),
      );
      return;
    }
    void edit({
      environmentId: state.authorityId,
      input: { expectedRevision: state.snapshot.revision, edits },
    }).then((result) => {
      if (result._tag !== "Failure") return;
      const error = Option.getOrNull(Cause.findErrorOption(result.cause));
      Dialog.alert(
        gt("Group change not saved"),
        isSharedGroupsError(error) && error.reason === "conflict"
          ? gt(
              "Shared groups changed on another device. The latest groups are loading; try your change again.",
            )
          : gt(
              "The shared groups environment could not save this change. Reconnect and try again.",
            ),
      );
    });
  };
  const editName = (title: string, initialValue: string, onSave: (value: string) => void) =>
    Dialog.prompt({
      title,
      initialValue,
      confirmText: gt("Save"),
      onConfirm: (value) => {
        const name = value.trim().slice(0, 80);
        if (name) onSave(name);
      },
    });

  const onRowAction = (thread: EnvironmentThreadShell, action: string) => {
    const key = `${thread.environmentId}:${thread.id}`;
    if (action === "thread-group:new") {
      editName(gt("New group"), thread.title.slice(0, 80), (title) =>
        update((previous) => [
          { id: randomUUID(), title, members: [key], collapsed: false },
          ...moveThreadToGroup(previous, key, null),
        ]),
      );
    } else if (action === "thread-group:remove") {
      update((previous) => moveThreadToGroup(previous, key, null));
    } else if (action.startsWith("thread-group:move:")) {
      update((previous) =>
        moveThreadToGroup(previous, key, action.slice("thread-group:move:".length)),
      );
    }
  };

  const notices = {
    "authority-conflict": gt("Shared groups environments disagree about their authority."),
    "not-configured": gt("Shared groups environment is not configured."),
    permission: gt("Connect to the shared groups environment with permission to read chats."),
    "read-only": gt("Shared groups are read-only until their environment reconnects."),
  };
  return {
    groups,
    loaded,
    editable: state.editable,
    notice: migration?.conflicts.length
      ? gt(
          "Some local groups could not be fully imported. The originals are preserved on this device.",
        )
      : state.error
        ? notices[state.error as keyof typeof notices]
        : null,
    onRowAction,
    toggle: (id: string) =>
      update((previous) =>
        previous.map((group) =>
          group.id === id ? { ...group, collapsed: !group.collapsed } : group,
        ),
      ),
    rename: (group: ThreadGroup) =>
      editName(gt("Rename group"), group.title, (title) =>
        update((previous) =>
          previous.map((entry) => (entry.id === group.id ? { ...entry, title } : entry)),
        ),
      ),
    ungroup: (id: string) => update((previous) => previous.filter((group) => group.id !== id)),
  };
}
