import { useAtomValue } from "@effect/atom-react";
import { StackActions, useNavigation } from "@react-navigation/native";
import type { ContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  canSnooze,
  effectiveSnoozed,
  threadNeedsQueuedSettlement,
} from "@t3tools/client-runtime/state/thread-settled";
import { AuthOrchestrationOperateScope, eventSnoozeAllowed } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useState, type ReactNode } from "react";
import { View } from "react-native";

import type { AppBarMenuItem } from "../../components/ui/AppBar.types";
import * as Dialog from "../../components/ui/Dialog";
import { useBarOverlap } from "../../components/ui/useBarInset";
import { useNowMinuteMs } from "../../lib/clock";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { useEnvironmentServerConfig, useProject } from "../../state/entities";
import { jiraThreadAnnotationsAtom } from "../../state/jira";
import { threadListEnvironmentsAtom } from "../../state/presentation";
import { useEnvironmentScope } from "../../state/session";
import { useThreadListActions } from "../home/useThreadListActions";
import { useAdaptiveWorkspaceLayout } from "../layout/AdaptiveWorkspaceLayout";
import { PullRequestGlyph } from "../pull-requests/pullRequestGlyphs";
import { CustomSnoozeSheet } from "./CustomSnoozeSheet";
import { promptJiraSnooze } from "./prompt-jira-snooze";
import { threadContextMenuItem, threadLifecycleMenuItems } from "./threadHeaderMenu";
import {
  resolveThreadListV2SnoozeMenuSelection,
  resolveThreadListV2SnoozePresets,
} from "./threadListV2";

/** The open thread's own actions for the header menu: settle, snooze, and the context it has used. */
export function useThreadLifecycleMenu(
  thread: EnvironmentThreadShell | null,
  contextWindow: ContextWindowSnapshot | null,
): { readonly items: ReadonlyArray<AppBarMenuItem>; readonly sheet: ReactNode } {
  const gt = useGT();
  const m = useMessages();
  const nowMs = useNowMinuteMs();
  const now = new Date(nowMs).toISOString();
  const navigation = useNavigation();
  const { layout } = useAdaptiveWorkspaceLayout();
  const barOverlap = useBarOverlap();
  const threadKey = thread ? scopedThreadKey(thread.environmentId, thread.id) : null;
  const [customSnoozeKey, setCustomSnoozeKey] = useState<string | null>(null);
  // The header stays mounted across threads; a picker left open must not return with its thread.
  if (customSnoozeKey !== null && customSnoozeKey !== threadKey) setCustomSnoozeKey(null);
  const { settleThread, snoozeThread, unsettleThread, unsnoozeThread } =
    useThreadListActions("header");
  const canOperate = useEnvironmentScope(
    thread?.environmentId ?? null,
    AuthOrchestrationOperateScope,
  );
  const config = useEnvironmentServerConfig(thread?.environmentId ?? null);
  const project = useProject(thread);
  const environments = useAtomValue(threadListEnvironmentsAtom);
  const jiraAnnotations = useAtomValue(jiraThreadAnnotationsAtom);
  const contextItem = threadContextMenuItem(contextWindow, m);
  const context = contextItem ? [contextItem] : [];
  if (!thread || !canOperate || config === null || thread.archivedAt !== null)
    return { items: context, sheet: null };

  const { environmentId } = thread;
  const presets = environments.snoozePresetsByEnvironmentId.get(environmentId);
  const eventSnooze = environments.eventSnoozeByEnvironmentId.get(environmentId);
  const eventAllowed = (kind: "pull-request" | "jira") =>
    project !== null &&
    eventSnooze !== undefined &&
    eventSnoozeAllowed(eventSnooze.rules, project, kind);
  const displayedPresets = resolveThreadListV2SnoozePresets(
    { secondary: "snooze", now, presets },
    m,
  );
  const snoozeChoices = (): AppBarMenuItem[] => [
    ...displayedPresets.map((preset) => ({
      id: `snooze:${preset.id}`,
      title: preset.label,
      subtitle: preset.whenLabel,
      onPress: () => {
        // The menu can stay open past a preset's time.
        const selection = resolveThreadListV2SnoozeMenuSelection({
          event: `snooze:${preset.id}`,
          displayedPresets,
          now: new Date(),
          presets,
        });
        if (selection._tag === "selected") void snoozeThread(thread, selection.preset.snoozedUntil);
        else
          Dialog.alert(
            gt("Could not snooze thread"),
            gt("That snooze time has passed. Choose another time."),
          );
      },
    })),
    {
      id: "snooze:custom",
      title: gt("Custom…", { $context: "custom snooze time" }),
      onPress: () => setCustomSnoozeKey(threadKey),
    },
    ...(eventAllowed("pull-request")
      ? thread.pullRequests
          .filter((link) => link.source !== "stack-dismissed")
          .map((link, index) => ({
            id: `snooze:pr:${index}`,
            title: gt("PR #{number}: approval or comment", { number: link.number }),
            icon: PullRequestGlyph.pullRequest,
            onPress: () =>
              void snoozeThread(thread, {
                snoozeCondition: {
                  kind: "pull-request",
                  pullRequest: {
                    host: link.host,
                    repository: link.repository,
                    number: link.number,
                  },
                },
              }),
          }))
      : []),
    ...(eventAllowed("jira")
      ? [
          {
            id: "snooze:jira",
            title: gt("Until a Jira comment…"),
            icon: "text.bubble",
            onPress: () =>
              promptJiraSnooze(
                {
                  configured: eventSnooze?.jiraConfigured === true,
                  initialKey:
                    jiraAnnotations.get(environmentId)?.threads[thread.id]?.[0]?.key ?? "",
                  onSnooze: (choice) => void snoozeThread(thread, choice),
                },
                m,
              ),
          },
        ]
      : []),
  ];
  const queuesSettle =
    config.environment.capabilities.threadQueuedSettlement === true &&
    threadNeedsQueuedSettlement(thread);
  const settle = async () => {
    const settled = await settleThread(thread);
    // A queued settle leaves the thread running, and a split view already shows the list.
    if (!settled || queuesSettle || thread.queuedSettlement != null || layout.usesSplitView) return;
    if (!navigation.isFocused()) return;
    // A thread link can reuse this page for another thread while the settle is in flight.
    const state = navigation.getState();
    const shown = state?.routes[state.index]?.params as
      | ReactNavigation.RootParamList["Thread"]
      | undefined;
    if (shown?.environmentId === environmentId && shown?.threadId === thread.id)
      navigation.dispatch(StackActions.popTo("Home"));
  };
  const items = threadLifecycleMenuItems(
    {
      settled: thread.settledOverride === "settled",
      snoozed: effectiveSnoozed(thread, { now }),
      settleLabel:
        thread.queuedSettlement != null
          ? gt("Cancel queued settle")
          : queuesSettle
            ? gt("Queue settle")
            : gt("Settle", { $context: "verb, thread action" }),
      snoozeChoices: canSnooze(thread, { now }) ? snoozeChoices() : null,
      onSettle: () => void settle(),
      onUnsettle: () => void unsettleThread(thread),
      onWake: () => void unsnoozeThread(thread),
    },
    m,
  );
  return {
    items: [...items, ...context],
    sheet:
      customSnoozeKey === threadKey ? (
        // The iOS popover opens beside its parent: a strip under the bar leaves it room below.
        <View
          collapsable={false}
          pointerEvents="none"
          style={{ position: "absolute", top: barOverlap, left: 0, right: 0, height: 1, zIndex: 1 }}
        >
          <CustomSnoozeSheet
            onClose={() => setCustomSnoozeKey(null)}
            onSnooze={(snoozedUntil) => void snoozeThread(thread, snoozedUntil)}
          />
        </View>
      ) : null,
  };
}
