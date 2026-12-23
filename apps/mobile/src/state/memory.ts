import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "@t3tools/client-runtime/state/runtime";
import { AuthOrchestrationReadScope, WS_METHODS } from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { connectionAtomRuntime } from "../connection/runtime";
import { environmentSession, sessionHasScope } from "./session";
import { workspaceConnections } from "./workspace";

export const memorySnapshot = createEnvironmentRpcSubscriptionAtomFamily(connectionAtomRuntime, {
  label: "mobile:memory:subscribe",
  tag: WS_METHODS.memorySubscribe,
  idleTtlMs: 0,
});

export const editMemory = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "mobile:memory:edit",
  tag: WS_METHODS.memoryEdit,
});

// Read lightweight status from every connected copy. Only the chosen host streams the inbox.
export const memoryHostsAtom = Atom.make((get) => {
  const connected = get(workspaceConnections.environmentsAtom).filter(
    (host) => host.isEnabled && host.connectionState === "connected",
  );
  const hosts = connected.flatMap(({ environmentId, environmentLabel }) => {
    const session = get(environmentSession.sessionStateAtom(environmentId));
    if (!sessionHasScope(session, AuthOrchestrationReadScope)) return [];
    const result = get(memorySnapshot({ environmentId, input: { statusOnly: true } }));
    return [
      {
        environmentId,
        label: environmentLabel,
        status: AsyncResult.getOrElse(result, () => null),
        failed: result._tag === "Failure",
        writable: get(editMemory.permissionAtom(environmentId)),
      },
    ];
  });
  return { hosts, offline: !connected.length };
});
