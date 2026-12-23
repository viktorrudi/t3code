import type { MemoryEntry } from "@t3tools/contracts";
import { parseThreadLinkHref } from "@t3tools/shared/threadLinks";
import { useGT, useLocale } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { useQuietThreadShell } from "../../state/entities";
import { useWorkspaceState } from "../../state/workspace";
import { useOpenWorkspaceDetail } from "../layout/useOpenWorkspaceDetail";

/** Hermes has no `Intl.RelativeTimeFormat`, so the relative wording comes from our messages. */
function useMemoryDate(value: string, today: string) {
  const gt = useGT();
  const locale = useLocale();
  // Entries have a calendar date, with no time or offset.
  const day = Date.parse(value);
  if (!Number.isFinite(day)) return { label: value, full: value };
  const days = Math.round((Date.parse(today) - day) / 86_400_000);
  const full = new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: "UTC" }).format(day);
  // A machine with a fast clock can date an entry tomorrow.
  if (days === 0 || days === -1) return { label: gt("today"), full };
  if (days === 1) return { label: gt("yesterday"), full };
  if (days > 1 && days < 30)
    return {
      label: gt("{count, plural, one {{count} day ago} other {{count} days ago}}", { count: days }),
      full,
    };
  const sameYear = today.slice(0, 4) === value.slice(0, 4);
  const label = new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
    ...(sameYear ? {} : { year: "numeric" }),
  }).format(day);
  return { label, full };
}

export function MemorySource(props: {
  readonly entry: MemoryEntry;
  /** UTC `YYYY-MM-DD`. */
  readonly today: string;
}) {
  const { entry } = props;
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const openDetail = useOpenWorkspaceDetail();
  const { environments } = useWorkspaceState();
  const evidenceLink = entry.evidence ? parseThreadLinkHref(entry.evidence) : null;
  const linked = evidenceLink?.environmentId
    ? { environmentId: evidenceLink.environmentId, threadId: evidenceLink.threadId }
    : null;
  const source = entry.sourceThread ?? linked;
  // A chat on a machine this phone is not paired with has nowhere to open.
  const thread =
    source && environments.some((item) => item.environmentId === source.environmentId)
      ? source
      : null;
  const shell = useQuietThreadShell(thread);
  const evidence = linked && thread ? undefined : entry.evidence;
  const date = useMemoryDate(entry.updated, props.today);
  const author = {
    user: gt("You"),
    agent: gt("Agent"),
    "import-claude": "Claude",
    "import-codex": "Codex",
    dream: gt("Dream"),
  }[entry.source];
  const reach = [...(entry.machines ?? []), ...(entry.providers ?? [])];
  const threadTitle = shell?.title.trim() || gt("Open thread");

  return (
    <View>
      <View className="flex-row flex-wrap items-center gap-x-3">
        <Text
          textRole="caption"
          className="py-1.5 text-foreground-tertiary"
          accessibilityLabel={[author, date.full, ...reach].join(", ")}
        >
          {[author, date.label, ...reach].join(" · ")}
        </Text>
        {thread ? (
          <Pressable
            accessibilityRole="link"
            accessibilityLabel={gt("Open source chat: {title}", { title: threadTitle })}
            hitSlop={{ top: 8, bottom: 8 }}
            onPress={() =>
              openDetail({
                name: "Thread",
                params: {
                  environmentId: String(thread.environmentId),
                  threadId: String(thread.threadId),
                },
              })
            }
            className="min-w-0 shrink flex-row items-center gap-1.5 py-1.5 active:opacity-60"
          >
            <SymbolView name="text.bubble" size={13} tintColorClassName="accent-primary-text" />
            <Text textRole="caption" numberOfLines={1} className="shrink text-primary-text">
              {threadTitle}
            </Text>
          </Pressable>
        ) : null}
        {evidence ? (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded }}
            hitSlop={{ top: 8, bottom: 8, right: 8 }}
            onPress={() => setExpanded((value) => !value)}
            className="flex-row items-center gap-1 py-1.5 active:opacity-60"
          >
            <Text textRole="caption" className="font-t3-medium text-foreground-muted">
              {gt("Source")}
            </Text>
            <SymbolView
              name={expanded ? "chevron.up" : "chevron.down"}
              size={9}
              tintColorClassName="accent-icon-muted"
            />
          </Pressable>
        ) : null}
      </View>
      {evidence && expanded ? (
        <Text
          selectable
          textRole="label"
          className="mb-1.5 rounded-xl bg-subtle px-3 py-2 text-foreground-muted"
        >
          {evidence}
        </Text>
      ) : null}
    </View>
  );
}
