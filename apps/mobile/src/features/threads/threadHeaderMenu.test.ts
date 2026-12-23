import { expect, it, vi } from "vite-plus/test";

import {
  findAppBarMenuItem,
  menuActionsFromAppBarItems,
} from "../../components/ui/menuActionItems";
import {
  threadContextMenuItem,
  threadHeaderMenuItems,
  threadLifecycleMenuItems,
} from "./threadHeaderMenu";

it("routes repeated action ids in nested ticket menus to their own ticket", () => {
  const first = vi.fn();
  const second = vi.fn();
  const items = threadHeaderMenuItems([
    {
      title: "Jira",
      icon: "tag",
      items: [
        {
          id: "RET-1",
          title: "RET-1",
          items: [{ id: "open-issue", title: "Open issue", onPress: first }],
        },
        {
          id: "RET-2",
          title: "RET-2",
          items: [{ id: "open-issue", title: "Open issue", onPress: second }],
        },
      ],
    },
  ]);
  const secondAction = menuActionsFromAppBarItems(items)[0]?.subactions?.[1]?.subactions?.[0];
  expect(secondAction).toBeDefined();
  findAppBarMenuItem(items, secondAction!.id!)?.onPress();
  expect(second).toHaveBeenCalledOnce();
  expect(first).not.toHaveBeenCalled();
});

it.each([
  [false, false, true, ["settle", "snooze"]],
  [false, false, false, ["settle"]],
  [true, false, true, ["unsettle", "snooze"]],
  [false, true, false, ["settle", "wake"]],
])(
  "leads with settle, then snooze, with their reverses (settled %s, snoozed %s, snoozable %s)",
  (settled, snoozed, snoozable, expected) => {
    const items = threadLifecycleMenuItems({
      settled,
      snoozed,
      settleLabel: "Settle",
      snoozeChoices: snoozable ? [] : null,
      onSettle: vi.fn(),
      onUnsettle: vi.fn(),
      onWake: vi.fn(),
    });
    expect(items.map((item) => item.id)).toEqual(expected);
    expect(items[0]).toHaveProperty("onPress");
  },
);

it("shows used against available context, and only the used part without a known window", () => {
  expect(
    threadContextMenuItem({ usedTokens: 50_000, maxTokens: 200_000, remainingTokens: 150_000 }),
  ).toMatchObject({ title: "Context: 50K of 200K", subtitle: "150K available", disabled: true });
  expect(
    threadContextMenuItem({ usedTokens: 50_000, maxTokens: null, remainingTokens: null }),
  ).toMatchObject({ title: "Context: 50K used" });
  expect(threadContextMenuItem(null)).toBeNull();
});
