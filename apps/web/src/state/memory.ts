import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "@t3tools/client-runtime/state/runtime";
import { WS_METHODS } from "@t3tools/contracts";
import { connectionAtomRuntime } from "../connection/runtime";

export const memorySnapshot = createEnvironmentRpcSubscriptionAtomFamily(connectionAtomRuntime, {
  label: "memory:subscribe",
  tag: WS_METHODS.memorySubscribe,
  idleTtlMs: 0,
});

export const editMemory = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "memory:edit",
  tag: WS_METHODS.memoryEdit,
});
