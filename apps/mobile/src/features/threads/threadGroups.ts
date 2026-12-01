import { threadGroupPresentation } from "@t3tools/client-runtime/state/thread-group-status";
import type { EnvironmentId } from "@t3tools/contracts";
import type { ThreadGroup } from "../../persistence/mobile-preferences";
import {
  withThreadListV2Dividers,
  type ThreadListV2ListItem,
  type ThreadListV2ThreadListItem,
} from "./threadListV2";

export function moveThreadToGroup(
  groups: ReadonlyArray<ThreadGroup>,
  threadKey: string,
  targetId: string | null,
): ReadonlyArray<ThreadGroup> {
  if (targetId !== null && !groups.some((group) => group.id === targetId)) return groups;
  return groups.flatMap((group) => {
    if (group.id === targetId) {
      return [
        group.members.includes(threadKey)
          ? group
          : { ...group, members: [...group.members, threadKey], collapsed: false },
      ];
    }
    if (!group.members.includes(threadKey)) return [group];
    const members = group.members.filter((key) => key !== threadKey);
    return members.length > 0 ? [{ ...group, members }] : [];
  });
}

export function groupActiveThreadRows(
  rows: ReadonlyArray<ThreadListV2ListItem>,
  groups: ReadonlyArray<ThreadGroup>,
  options?: {
    readonly members: ReadonlyArray<ThreadListV2ListItem>;
    readonly workingShelfEnabled: boolean;
    readonly workingShelfExpanded: boolean;
    readonly connectedEnvironmentIds: ReadonlySet<EnvironmentId>;
    readonly disabled: boolean;
    readonly selectedThreadKey?: string | null;
  },
): ReadonlyArray<ThreadListV2ListItem> {
  if (groups.length === 0) return rows;
  const memberRows = (options?.members ?? rows).filter(
    (row): row is ThreadListV2ThreadListItem => row.type === "v2-thread",
  );
  const byKey = new Map(
    memberRows.map((row) => [`${row.item.thread.environmentId}:${row.item.thread.id}`, row]),
  );
  const used = new Set<string>();
  const normal: ThreadListV2ListItem[] = [];
  const working: ThreadListV2ListItem[] = [];
  let workingCount = 0;
  for (const group of groups) {
    const present = group.members.flatMap((key) => {
      const row = byKey.get(key);
      if (!row || used.has(key)) return [];
      used.add(key);
      return [{ ...row, canMoveUp: false, canMoveDown: false }];
    });
    if (!present.length) continue;
    const connected =
      options?.connectedEnvironmentIds ??
      new Set(present.map((row) => row.item.thread.environmentId));
    const presentation = threadGroupPresentation(
      present.map((row) => row.item.thread),
      connected,
    );
    const inWorking = options?.workingShelfEnabled === true && presentation.working;
    if (inWorking) workingCount += presentation.workingCount;
    const listed =
      group.collapsed || (inWorking && !options?.workingShelfExpanded)
        ? present.filter(
            (row) =>
              `${row.item.thread.environmentId}:${row.item.thread.id}` ===
              options?.selectedThreadKey,
          )
        : present;
    if (inWorking && !options?.workingShelfExpanded && listed.length === 0) continue;
    const block: ThreadListV2ListItem[] = [
      {
        type: "v2-thread-group",
        key: `v2-thread-group:${group.id}`,
        group,
        count: present.length,
        status: presentation.status,
      },
      ...listed,
    ];
    (inWorking ? working : normal).push(...block);
  }
  const result = rows.filter(
    (row) =>
      row.type !== "v2-thread" ||
      !used.has(`${row.item.thread.environmentId}:${row.item.thread.id}`),
  );
  result.unshift(...normal);
  if (workingCount > 0) {
    const header = result.findIndex((row) => row.type === "v2-working-shelf");
    if (header >= 0) {
      const current = result[header];
      if (current?.type === "v2-working-shelf")
        result[header] = { ...current, count: current.count + workingCount };
      result.splice(header + 1, 0, ...working);
    } else {
      const nextShelf = result.findIndex(
        (row) => row.type === "v2-snoozed-shelf" || row.type === "v2-settled-shelf",
      );
      result.splice(
        nextShelf < 0 ? result.length : nextShelf,
        0,
        {
          type: "v2-working-shelf",
          key: "v2-working-shelf",
          count: workingCount,
          expanded: options?.workingShelfExpanded ?? true,
          disabled: options?.disabled ?? false,
        },
        ...working,
      );
    }
  }
  return withThreadListV2Dividers(result);
}
