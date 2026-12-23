import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { memoryBindings, projectScope } from "@t3tools/client-runtime/memory";
import { repairPrompt, selectMemoryHost, syncProblem } from "@t3tools/client-runtime/memory-sync";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import {
  MemoryError,
  type EnvironmentId,
  type MemoryEdit,
  type MemorySnapshot,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react-native";
import { useContext, useRef, useState } from "react";
import { useNowMinuteMs } from "../../lib/clock";
import { useProjects } from "../../state/entities";
import { editMemory, memoryHostsAtom, memorySnapshot } from "../../state/memory";
import { formatEnvironmentQueryError, useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";

const isMemoryError = Schema.is(MemoryError);
type ScopeChoice = { value: string; label: string; project?: EnvironmentProject };

export function useMemory() {
  const gt = useGT();
  const projects = useProjects();
  const registry = useContext(RegistryContext);
  const { hosts, offline } = useAtomValue(memoryHostsAtom);
  // A reconnecting peer can still have yesterday's inbox. Keep editing on the current copy.
  const [preferred, setPreferred] = useState<EnvironmentId>();
  const primary = selectMemoryHost(
    hosts,
    hosts.find((host) => host.environmentId === preferred),
  );
  const environmentId = primary?.environmentId;
  if (environmentId && preferred !== environmentId) setPreferred(environmentId);
  const query = useEnvironmentQuery(
    environmentId ? memorySnapshot({ environmentId, input: {} }) : null,
  );
  const run = useAtomCommand(editMemory, { reportFailure: false });
  const [saved, setSaved] = useState<{ base: MemorySnapshot; result: MemorySnapshot } | null>(null);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const snapshot = saved && saved.base === query.data ? saved.result : query.data;
  const canEdit = Boolean(
    primary?.writable &&
    snapshot?.available &&
    primary.status?.sync?.blocked == null &&
    snapshot?.sync?.blocked == null,
  );
  const error = offline
    ? gt("Offline")
    : !hosts.length
      ? gt("You don’t have permission to read memory.")
      : hosts.every((host) => host.failed)
        ? gt("Memory store unavailable")
        : query.error;
  const refresh = () => {
    for (const host of hosts) {
      registry.refresh(
        memorySnapshot({ environmentId: host.environmentId, input: { statusOnly: true } }),
      );
    }
    if (environmentId) query.refresh();
  };
  const { bound, unbound } = memoryBindings(snapshot?.projects ?? [], projects);
  const scopes: ScopeChoice[] = [
    { value: "personal/_all", label: gt("All sessions") },
    { value: "work/_all", label: gt("All work sessions") },
    ...(snapshot?.projects ?? []).map((memory) => {
      const project = bound.get(memory);
      return {
        value: projectScope(memory),
        label: memory.title + " · " + (memory.domain === "work" ? gt("Work") : gt("Personal")),
        ...(project ? { project } : {}),
      };
    }),
  ];
  const messages = {
    blocked: gt("Sync blocked"),
    unavailable: gt("Memory store unavailable"),
    invalid: gt("Some memory files could not be read."),
    stalled: gt("Memory sync has stalled."),
    different: gt("Memory still differs between environments."),
    unverified: gt("Couldn’t verify memory sync."),
  };
  const now = useNowMinuteMs();
  const warnings = hosts.flatMap((host) => {
    const other = host.environmentId === environmentId ? undefined : (primary?.status ?? undefined);
    const status = host.status ?? undefined;
    const reason = host.failed ? "unverified" : status && syncProblem(status, now, other);
    if (!reason || reason === "propagating") return [];
    return [
      {
        environmentId: host.environmentId,
        label: host.label,
        message: messages[reason],
        prompt: repairPrompt(`${host.label} (${host.environmentId})`, reason, status, other),
      },
    ];
  });
  const clearError = () => setSaveError(null);
  const save = async (edit: MemoryEdit) => {
    if (!canEdit || !environmentId || !snapshot || !query.data || inFlight.current) return false;
    inFlight.current = true;
    setBusy(true);
    clearError();
    const result = await run({
      environmentId,
      input: { expectedRevision: snapshot.revision, edit },
    });
    inFlight.current = false;
    setBusy(false);
    if (result._tag === "Failure") {
      const failure = squashAtomCommandFailure(result);
      if (isMemoryError(failure) && failure.reason === "conflict") {
        setSaveError(gt("Memory changed. Review the latest version before trying again."));
        query.refresh();
      } else if (isMemoryError(failure) && failure.reason === "budget") {
        setSaveError(gt("Retire a rule or turn it into a note to make room."));
      } else {
        setSaveError(formatEnvironmentQueryError(result.cause));
      }
      return false;
    }
    setSaved({ base: query.data, result: result.value });
    return true;
  };
  return {
    snapshot,
    error,
    refresh,
    canEdit,
    busy,
    save,
    saveError,
    clearError,
    scopes,
    unbound,
    warnings,
  };
}
