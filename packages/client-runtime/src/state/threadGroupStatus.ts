import type { EnvironmentId } from "@t3tools/contracts";
import type { EnvironmentThreadShell } from "./models.ts";
import { isThreadWorking } from "./threadInbox.ts";
import { resolveThreadListV2RowStatus, type ThreadListV2Status } from "./threadListStatus.ts";

export type ThreadGroupStatus = ThreadListV2Status | "unavailable";
const priority: ReadonlyArray<ThreadListV2Status> = [
  "approval",
  "input",
  "request",
  "working",
  "limited",
  "failed",
  "waiting",
  "ready",
];

export function threadGroupPresentation(
  members: ReadonlyArray<EnvironmentThreadShell>,
  connected: ReadonlySet<EnvironmentId>,
) {
  const available = members.filter((member) => connected.has(member.environmentId));
  const statuses = new Set(available.map(resolveThreadListV2RowStatus));
  const status: ThreadGroupStatus = priority.find((value) => statuses.has(value)) ?? "unavailable";
  return {
    working: available.some(isThreadWorking),
    workingCount: available.filter(isThreadWorking).length,
    status:
      available.length !== members.length && (status === "ready" || status === "waiting")
        ? ("unavailable" as const)
        : status,
  };
}
