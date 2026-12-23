import { LegendList } from "@legendapp/list/react-native";
import type { MemoryEdit, MemoryEntry, MemorySnapshot, MemoryStatus } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { use, useEffect, useState } from "react";
import { Platform, Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { EmptyState } from "../../components/ui/EmptyState";
import { ErrorBanner } from "../../components/ui/ErrorBanner";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { Toast } from "../../components/ui/Toast";
import { useContentTopInset } from "../../components/ui/useBarInset";
import { useNowMinuteMs } from "../../lib/clock";
import { useNativeColumnLayoutMetrics } from "../../native/native-layout-metrics";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { NativeWorkspaceTabActivityContext } from "../../native/v5-workspace-context";
import { ListFilterMenu } from "../layout/workspace/ListFilterMenu";
import { useOpenSettingsAction } from "../layout/workspace/useOpenSettingsAction";
import { useWorkspaceTabs } from "../layout/workspace/WorkspaceTabsContext";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { choiceActions, MemoryWarning, RuleBudget } from "./MemoryControls";
import { MemoryRow } from "./MemoryRow";
import { BindProjectSheet, MemoryEditorSheet } from "./MemorySheets";
import { filterByScope } from "@t3tools/client-runtime/memory";
import { useMemory } from "./useMemory";

type StatusFilter = MemoryStatus | "all";
type Editor = {
  readonly target: "new" | "bind" | MemoryEntry;
  readonly snapshot: MemorySnapshot;
};
type Notice = { readonly message: string; readonly undo?: MemoryEdit };

const NOTICE_MS = 6_000;

export function MemoryScreen() {
  const gt = useGT();
  const memory = useMemory();
  const openSettings = useOpenSettingsAction();
  const headerOnly = use(NativeWorkspaceTabActivityContext)?.headerOnly === true;
  const today = new Date(useNowMinuteMs()).toISOString().slice(0, 10);
  const insets = useSafeAreaInsets();
  const contentTopInset = useContentTopInset();
  const columnSafeBottom = useNativeColumnLayoutMetrics()?.safeArea.bottom;
  const safeBottom = Platform.OS === "ios" ? (columnSafeBottom ?? insets.bottom) : insets.bottom;
  const bottomClearance = useWorkspaceTabs()?.bottomClearance ?? 0;
  const bottomInset = Math.max(safeBottom, bottomClearance);
  // Sits where the thread list's undo notice does, above the tab bar.
  const toastBottom = Math.max(safeBottom, bottomClearance - 32) + 8;

  const [chosenStatus, setStatus] = useState<StatusFilter | null>(null);
  const [kind, setKind] = useState("");
  const [scope, setScope] = useState("");
  const [editor, setEditor] = useState<Editor | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);

  const snapshot = memory.snapshot?.available ? memory.snapshot : null;
  const pending = snapshot?.entries.filter((entry) => entry.status === "pending").length ?? 0;
  // Fixed by the first snapshot, so clearing the inbox does not switch lists.
  if (snapshot && chosenStatus === null) setStatus(pending > 0 ? "pending" : "active");
  const status = chosenStatus ?? "pending";
  // Kept apart from `busy`, so a save does not flicker the header buttons.
  const blocked = !snapshot || !memory.canEdit || snapshot.sync?.blocked != null;
  const locked = blocked || memory.busy;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the notice leaves on a timer
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  const statusLabels: Record<MemoryStatus, string> = {
    pending: gt("Inbox"),
    active: gt("Active"),
    retired: gt("Retired"),
    dismissed: gt("Dismissed"),
  };
  const projectChoices = [{ value: "", label: gt("All projects") }, ...memory.scopes];
  const kindChoices = [
    { value: "", label: gt("All kinds") },
    { value: "rule", label: gt("Rule") },
    { value: "note", label: gt("Note") },
  ];
  const filtered = scope !== "" || kind !== "";
  const clearFilters = () => {
    setScope("");
    setKind("");
  };
  const rows = snapshot
    ? filterByScope(snapshot.entries, snapshot.projects, scope)
        .filter(
          (entry) =>
            (status === "all" || entry.status === status) && (!kind || entry.kind === kind),
        )
        .sort((left, right) => right.updated.localeCompare(left.updated))
    : [];

  const noticeFor = (edit: MemoryEdit): Notice | null => {
    if (edit.type === "accept")
      return { message: edit.kind === "rule" ? gt("Saved as rule") : gt("Saved as note") };
    if (edit.type === "dismiss")
      return { message: gt("Dismissed"), undo: { type: "reopen", id: edit.id } };
    if (edit.type === "reopen") return { message: gt("Moved to inbox") };
    if (edit.type !== "update" || edit.status === undefined) return null;
    const retired = edit.status === "retired";
    return {
      message: retired ? gt("Retired") : gt("Restored"),
      undo: { type: "update", id: edit.id, status: retired ? "active" : "retired" },
    };
  };
  const save = async (edit: MemoryEdit) => {
    setNotice(null);
    if (!(await memory.save(edit))) return false;
    setNotice(noticeFor(edit));
    return true;
  };
  const show = (target: Editor["target"]) => {
    if (!snapshot) return;
    memory.clearError();
    setNotice(null);
    setEditor({ target, snapshot });
  };
  const close = () => {
    memory.clearError();
    setEditor(null);
  };
  const submit = async (edit: MemoryEdit) => {
    if (!(await save(edit))) return;
    setEditor(null);
    // Show where a new memory or project landed.
    if (edit.type === "create" || edit.type === "bindProject") {
      setStatus("active");
      setKind("");
      setScope(edit.type === "create" ? edit.scope : `${edit.domain}/${edit.slug}`);
    }
  };

  const swipes = status === "pending" && rows.length > 0 && memory.canEdit;
  const header = (
    <View className="gap-3 px-5 pt-1 pb-3">
      {memory.warnings.map((warning) => (
        <MemoryWarning key={`${warning.label}:${warning.message}`} warning={warning} />
      ))}
      {snapshot && memory.error ? <ErrorBanner message={memory.error} /> : null}
      {snapshot ? (
        <>
          <SegmentedControl<StatusFilter>
            role="tab"
            options={[
              {
                value: "pending",
                label: pending ? gt("Inbox {count}", { count: pending }) : statusLabels.pending,
              },
              { value: "active", label: statusLabels.active },
              { value: "retired", label: statusLabels.retired },
              { value: "dismissed", label: statusLabels.dismissed },
            ]}
            selected={status}
            onSelect={setStatus}
          />
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            className="-mx-5"
            contentContainerClassName="items-center gap-2 px-5 py-0.5"
          >
            <ListFilterMenu
              label={projectChoices.find((item) => item.value === scope)?.label ?? scope}
              accessibilityLabel={
                projectChoices.find((item) => item.value === scope && scope !== "")?.label ??
                gt("Filter memory by project")
              }
              active={scope !== ""}
              actions={choiceActions(projectChoices, scope)}
              onSelect={(id) => setScope(projectChoices[Number(id)]?.value ?? "")}
            />
            <ListFilterMenu
              label={kindChoices.find((item) => item.value === kind)?.label ?? kind}
              accessibilityLabel={
                kindChoices.find((item) => item.value === kind && kind !== "")?.label ??
                gt("Filter memory by kind")
              }
              active={kind !== ""}
              actions={choiceActions(kindChoices, kind)}
              onSelect={(id) => setKind(kindChoices[Number(id)]?.value ?? "")}
            />
            {filtered ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt("Clear filters")}
                hitSlop={6}
                className="size-8 items-center justify-center active:opacity-60"
                onPress={clearFilters}
              >
                <SymbolView
                  name="xmark.circle.fill"
                  size={18}
                  tintColorClassName="accent-icon-muted"
                />
              </Pressable>
            ) : null}
          </ScrollView>
          {status === "retired" || status === "dismissed" ? null : (
            <RuleBudget snapshot={snapshot} scopes={memory.scopes} scope={scope} />
          )}
          {!memory.canEdit || swipes ? (
            <Text textRole="caption" className="text-foreground-muted">
              {memory.canEdit
                ? gt("Swipe right to save a note or left to dismiss.")
                : gt("Read only")}
            </Text>
          ) : null}
        </>
      ) : null}
    </View>
  );

  const unavailableDetail = [memory.error ?? memory.snapshot?.problem, memory.snapshot?.storePath]
    .filter(Boolean)
    .join("\n");
  const empty = snapshot ? (
    status === "pending" && pending === 0 ? (
      <EmptyState
        variant="plain"
        title={gt("Inbox empty")}
        detail={gt("Decisions agents suggest appear here for you to review.")}
      />
    ) : (
      <EmptyState
        variant="plain"
        title={gt("No matching memories")}
        detail={
          filtered
            ? gt("Try another project or kind.")
            : gt("Saved decisions with this status appear here.")
        }
        actionLabel={filtered ? gt("Clear filters") : undefined}
        onAction={filtered ? clearFilters : undefined}
      />
    )
  ) : memory.snapshot || memory.error ? (
    <EmptyState
      variant="plain"
      title={gt("Memory unavailable")}
      detail={unavailableDetail || gt("The memory store could not be read.")}
      actionLabel={gt("Retry")}
      onAction={memory.refresh}
    />
  ) : (
    <View className="items-center py-16">
      <AppActivityIndicator
        colorClassName="accent-icon"
        accessibilityLabel={gt("Loading memory")}
      />
    </View>
  );

  const renderRow = ({ item }: { readonly item: MemoryEntry }) => (
    <View className="px-5 pb-2.5">
      <MemoryRow
        entry={item}
        scopes={memory.scopes}
        status={status === "all" ? statusLabels[item.status] : null}
        today={today}
        canEdit={memory.canEdit}
        disabled={locked}
        edit={save}
        open={() => show(item)}
      />
    </View>
  );

  // The sheet outlives the snapshot, so a lost connection never drops a draft.
  const form = editor
    ? {
        snapshot: snapshot ?? editor.snapshot,
        scopes: memory.scopes,
        error:
          memory.saveError ??
          (blocked
            ? (memory.error ??
              (snapshot?.sync?.blocked != null ? gt("Sync blocked") : gt("Read only")))
            : null),
        busy: memory.busy,
        locked,
        onClose: close,
        save: (edit: MemoryEdit) => void submit(edit),
      }
    : null;
  const toast: (Notice & { readonly failed?: boolean }) | null = editor
    ? null
    : memory.saveError
      ? { message: memory.saveError, failed: true }
      : notice;
  const undo = toast?.undo;

  return (
    <SettingsScreen
      title={gt("Memory", { $context: "navigation tab, saved decisions and suggestions" })}
      workspaceRoot
      actions={[
        ...(memory.canEdit
          ? [
              {
                accessibilityLabel: gt("New memory"),
                icon: "plus" as const,
                disabled: blocked,
                onPress: () => show("new"),
              },
            ]
          : []),
        ...(openSettings ? [openSettings] : []),
      ]}
      menus={[
        {
          title: gt("Memory options"),
          icon: "ellipsis",
          items: [
            {
              id: "all",
              title: gt("All statuses"),
              selected: status === "all",
              onPress: () => setStatus(status === "all" ? "active" : "all"),
            },
            ...(memory.canEdit && memory.unbound.length > 0
              ? [
                  {
                    id: "bind",
                    title: gt("Bind project"),
                    subtitle: gt("Give a project its own memory"),
                    icon: "link",
                    disabled: blocked,
                    onPress: () => show("bind"),
                  },
                ]
              : []),
          ],
        },
      ]}
    >
      {headerOnly ? null : (
        <View className="flex-1 bg-screen">
          <LegendList
            data={rows}
            // A new status remounts the row, which clears its swipe offset.
            keyExtractor={(entry) => `${entry.id}:${entry.status}`}
            estimatedItemSize={150}
            renderScrollComponent={Platform.OS === "ios" ? NativeScrollView : undefined}
            contentInsetAdjustmentBehavior="never"
            contentInset={Platform.OS === "ios" ? { top: contentTopInset } : undefined}
            contentContainerStyle={{ paddingBottom: bottomInset + 12 }}
            alwaysBounceVertical
            refreshControl={
              <RefreshControl
                refreshing={false}
                onRefresh={memory.refresh}
                progressViewOffset={Platform.OS === "ios" ? 60 : undefined}
              />
            }
            renderItem={renderRow}
            // The list caches rows; a stale one would save against an old revision.
            extraData={renderRow}
            // Lifted above the rows so an iOS filter menu's dismissal morph is not covered.
            ListHeaderComponentStyle={{ zIndex: 1 }}
            ListHeaderComponent={header}
            ListEmptyComponent={empty}
          />
          {toast ? (
            <View
              key={toast.message}
              collapsable={false}
              pointerEvents="box-none"
              className="absolute inset-x-5 z-[100]"
              style={{ bottom: toastBottom }}
            >
              <Toast
                message={toast.message}
                tone={toast.failed ? "danger" : "success"}
                action={
                  undo
                    ? {
                        label: gt("Undo"),
                        onPress: () => {
                          setNotice(null);
                          void memory.save(undo);
                        },
                      }
                    : undefined
                }
                dismissMode="swipe"
                onDismiss={toast.failed ? memory.clearError : () => setNotice(null)}
              />
            </View>
          ) : null}
          {form && editor?.target === "bind" ? (
            <BindProjectSheet {...form} unbound={memory.unbound} />
          ) : form && editor && editor.target !== "bind" ? (
            <MemoryEditorSheet
              {...form}
              entry={editor.target === "new" ? null : editor.target}
              initialScope={scope}
              onReview={memory.clearError}
            />
          ) : null}
        </View>
      )}
    </SettingsScreen>
  );
}
