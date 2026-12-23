import type { ContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";
import { formatTokens } from "@t3tools/shared/usageFormat";
import { msg } from "gt-react-native";

import type { AppBarMenu, AppBarMenuItem } from "../../components/ui/AppBar.types";
import { m, type MessageResolver } from "../../i18n/messages";

function scopedMenuItems(items: ReadonlyArray<AppBarMenuItem>, prefix: string): AppBarMenuItem[] {
  return items.map((item, index) => {
    const id = `${prefix}:${index}`;
    return "items" in item
      ? { ...item, id, items: scopedMenuItems(item.items, id) }
      : { ...item, id };
  });
}

export function threadHeaderMenuItems(menus: ReadonlyArray<AppBarMenu>): AppBarMenuItem[] {
  return menus.map((menu, index) => ({
    id: `menu:${index}`,
    title: menu.status ? `${menu.title} · ${menu.status}` : menu.title,
    icon: typeof menu.icon === "string" ? menu.icon : menu.icon.ios,
    items: scopedMenuItems(menu.items, `menu:${index}`),
  }));
}

/** Settle leads the overflow menu, so opening the menu and pressing the same spot settles. */
export function threadLifecycleMenuItems(
  input: {
    readonly settled: boolean;
    readonly snoozed: boolean;
    readonly settleLabel: string;
    /** Null while the thread can't be snoozed, such as with a pending request. */
    readonly snoozeChoices: ReadonlyArray<AppBarMenuItem> | null;
    readonly onSettle: () => void;
    readonly onUnsettle: () => void;
    readonly onWake: () => void;
  },
  resolve: MessageResolver = m,
): AppBarMenuItem[] {
  return [
    input.settled
      ? {
          id: "unsettle",
          title: resolve(msg("Un-settle", { $context: "verb, thread action" })),
          icon: "arrow.uturn.backward",
          onPress: input.onUnsettle,
        }
      : {
          id: "settle",
          title: input.settleLabel,
          icon: "checkmark",
          onPress: input.onSettle,
        },
    ...(input.snoozed
      ? [
          {
            id: "wake",
            title: resolve(msg("Wake thread")),
            icon: "clock",
            onPress: input.onWake,
          },
        ]
      : input.snoozeChoices
        ? [
            {
              id: "snooze",
              title: resolve(msg("Snooze", { $context: "verb, thread action" })),
              icon: "clock",
              items: input.snoozeChoices,
            },
          ]
        : []),
  ];
}

/** A read-only line with the context the thread has used and what is left of its window. */
export function threadContextMenuItem(
  usage: Pick<ContextWindowSnapshot, "usedTokens" | "maxTokens" | "remainingTokens"> | null,
  resolve: MessageResolver = m,
): AppBarMenuItem | null {
  if (usage?.usedTokens == null) return null;
  const used = formatTokens(usage.usedTokens);
  return {
    id: "context",
    icon: "chart.bar.xaxis",
    disabled: true,
    onPress: () => undefined,
    ...(usage.maxTokens == null || usage.remainingTokens == null
      ? { title: resolve(msg("Context: {used} used", { used })) }
      : {
          title: resolve(
            msg("Context: {used} of {max}", { used, max: formatTokens(usage.maxTokens) }),
          ),
          subtitle: resolve(
            msg("{available} available", { available: formatTokens(usage.remainingTokens) }),
          ),
        }),
  };
}
