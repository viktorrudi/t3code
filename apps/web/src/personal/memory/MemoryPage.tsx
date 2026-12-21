import { useAtomValue } from "@effect/atom-react";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationReadScope,
  MemoryError,
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type MemoryEdit,
  type MemoryEntry,
  type MemorySnapshot,
  type MemoryStatus,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { Link } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { BrainIcon, InboxIcon, LinkIcon, PlusIcon } from "lucide-react";
import { useState } from "react";
import { WorkspacePageContainer } from "~/components/WorkspacePageContainer";
import { WorkspacePageHeader } from "~/components/WorkspacePageHeader";
import { toastManager } from "~/components/ui/toast";
import { Button } from "~/components/ui/button";
import { Kbd, KbdGroup } from "~/components/ui/kbd";
import { SidebarInset } from "~/components/ui/sidebar";
import { isElectron } from "~/env";
import { useProjects } from "~/state/entities";
import { useEnvironments, usePrimaryEnvironmentId } from "~/state/environments";
import { editMemory, memorySnapshot } from "~/state/memory";
import { formatEnvironmentQueryError, useEnvironmentQuery } from "~/state/query";
import { useEnvironmentsWithScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { useStableCallback } from "~/hooks/useStableCallback";
import { Picker, RuleBudget, useMemoryProjects } from "./MemoryControls";
import { BindProject, MemoryEditor } from "./MemoryDialogs";
import { MemoryRow } from "./MemoryRow";
import { MemoryWarning, SyncHealth, PeerHealth } from "./MemorySync";
import { filterByScope } from "./memory.logic";

const isMemoryError = Schema.is(MemoryError);

export function MemoryPage() {
  const gt = useGT();
  const { environments } = useEnvironments();
  const primary = usePrimaryEnvironmentId();
  const connected = environments.filter((item) => item.connection.phase === "connected");
  const readable = useEnvironmentsWithScope(connected, AuthOrchestrationReadScope);
  const writable = useEnvironmentsWithScope(connected, AuthOrchestrationOperateScope);
  const allowed = connected.filter((item) => readable.has(item.environmentId));
  const preferred = allowed.find((item) => item.environmentId === primary);
  const environment =
    preferred && writable.has(preferred.environmentId)
      ? preferred
      : (allowed.find((item) => writable.has(item.environmentId)) ?? preferred ?? allowed[0]);
  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <WorkspacePageHeader electron={isElectron}>
        <BrainIcon className="size-4 shrink-0 text-muted-foreground" />
        <h1 className="truncate text-sm font-medium">
          {gt("Memory", { $context: "shared agent decisions" })}
        </h1>
      </WorkspacePageHeader>
      <div className="topbar-scroll-fade min-h-0 flex-1 overflow-y-auto">
        <WorkspacePageContainer className="@container gap-3 pt-3">
          {environment ? (
            <EnvironmentMemory
              key={environment.environmentId}
              environmentId={environment.environmentId}
              label={environment.label}
            />
          ) : connected.length ? (
            <p>{gt("You don’t have permission to read memory.")}</p>
          ) : (
            <p className="text-sm text-muted-foreground">{gt("Offline")}</p>
          )}
        </WorkspacePageContainer>
      </div>
    </SidebarInset>
  );
}

function EnvironmentMemory({
  environmentId,
  label,
}: {
  environmentId: EnvironmentId;
  label: string;
}) {
  const gt = useGT();
  const canEdit = useAtomValue(editMemory.permissionAtom(environmentId));
  const query = useEnvironmentQuery(memorySnapshot({ environmentId, input: {} }));
  const snapshot = query.data;
  if (query.error)
    return (
      <div className="space-y-2 text-sm">
        <MemoryWarning label={label} problem="unverified" />
        <p>{query.error}</p>
        <Button variant="outline" onClick={query.refresh}>
          {gt("Retry")}
        </Button>
      </div>
    );
  if (!snapshot) return <p className="text-sm text-muted-foreground">{gt("Loading…")}</p>;
  if (!snapshot.available)
    return (
      <div className="space-y-2 wrap-anywhere text-sm">
        <MemoryWarning label={label} problem="unavailable" snapshot={snapshot} />
        <p>{snapshot.problem}</p>
        <p className="font-mono text-xs">{snapshot.storePath}</p>
        <Button variant="outline" render={<Link to="/settings/personal" />}>
          {gt("Memory store path")}
        </Button>
      </div>
    );
  return (
    <MemoryList
      key={snapshot.storePath}
      environmentId={environmentId}
      live={snapshot}
      canEdit={canEdit}
    />
  );
}

function SyncAlerts({
  snapshot,
  environmentId,
}: {
  snapshot: MemorySnapshot;
  environmentId: EnvironmentId;
}) {
  const { environments } = useEnvironments();
  const status = useEnvironmentQuery(
    memorySnapshot({ environmentId, input: { statusOnly: true } }),
  );
  const primary = status.data?.revision === snapshot.revision ? status.data : snapshot;
  const peers = environments.filter(
    (item) => item.environmentId !== environmentId && item.connection.phase === "connected",
  );
  const readable = useEnvironmentsWithScope(peers, AuthOrchestrationReadScope);
  return (
    <>
      <SyncHealth snapshot={primary} />
      {peers.map((item) => (
        <PeerHealth
          key={item.environmentId}
          environment={item}
          primary={primary}
          canRead={readable.has(item.environmentId)}
        />
      ))}
    </>
  );
}

type Editor = { target: "bind" | MemoryEntry | null };

function MemoryList({
  environmentId,
  live,
  canEdit,
}: {
  environmentId: EnvironmentId;
  live: MemorySnapshot;
  canEdit: boolean;
}) {
  const gt = useGT();
  const projects = useProjects();
  const run = useAtomCommand(editMemory, { reportFailure: false });
  const [saved, setSaved] = useState<{ base: MemorySnapshot; result: MemorySnapshot } | null>(null);
  // The edit response can arrive before the next stream snapshot.
  const snapshot = saved?.base === live ? saved.result : live;
  const { scopes, unbound } = useMemoryProjects(
    snapshot.projects,
    projects.filter((item) => !item.archivedAt && !item.isScratch),
  );
  const [editor, setEditor] = useState<Editor | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [scope, setScope] = useState("");
  const [kind, setKind] = useState("");
  const pending = snapshot.entries.filter((item) => item.status === "pending").length;
  const [status, setStatus] = useState<string>(pending ? "pending" : "active");
  const statuses: Record<MemoryStatus, string> = {
    pending: gt("Inbox"),
    active: gt("Active"),
    retired: gt("Retired"),
    dismissed: gt("Dismissed"),
  };
  const rows = filterByScope(snapshot.entries, snapshot.projects, scope)
    .filter((entry) => (!status || entry.status === status) && (!kind || entry.kind === kind))
    .sort((a, b) => b.updated.localeCompare(a.updated));
  const open = (target: Editor["target"]) => {
    setError(null);
    setEditor({ target });
  };
  const close = () => {
    setError(null);
    setEditor(null);
  };
  // Undo toasts call this after the snapshot has moved on, so it must read the latest revision.
  const save = useStableCallback(async (edit: MemoryEdit) => {
    if (busy || !canEdit) return false;
    setBusy(true);
    setError(null);
    const result = await run({
      environmentId,
      input: { expectedRevision: snapshot.revision, edit },
    });
    setBusy(false);
    if (result._tag === "Failure") {
      const failure = squashAtomCommandFailure(result);
      let message: string;
      if (isMemoryError(failure) && failure.reason === "conflict") {
        message = gt("Memory changed. Review the latest version before trying again.");
      } else if (isMemoryError(failure) && failure.reason === "budget") {
        message = gt("Retire a rule or turn it into a note to make room.");
      } else message = formatEnvironmentQueryError(result.cause);
      if (editor) setError(message);
      else toastManager.add({ type: "error", title: message });
      return false;
    }
    setSaved({ base: live, result: result.value });
    if (edit.type === "create" || edit.type === "update" || edit.type === "bindProject") close();
    if (edit.type === "create" || edit.type === "reopen" || edit.type === "bindProject") {
      setStatus(edit.type === "reopen" ? "pending" : "active");
      setKind("");
      setScope(
        edit.type === "bindProject"
          ? `${edit.domain}/${edit.slug}`
          : edit.type === "create"
            ? edit.scope
            : "",
      );
    }
    return true;
  });
  const disabled = busy || !canEdit || snapshot.sync?.blocked != null;
  const shortcuts = [
    [["↑", "↓"], gt("Navigate")],
    [["A"], gt("Always apply")],
    [["N"], gt("Save note")],
    [["D"], gt("Dismiss")],
    [["E"], gt("Edit")],
  ] as const;
  const dialog = { snapshot, scopes, busy, error, onClose: close, save };
  return (
    <>
      <SyncAlerts snapshot={snapshot} environmentId={environmentId} />
      <div className="flex flex-wrap items-center gap-1 @sm:gap-2">
        <Button
          variant={status === "pending" ? "secondary" : "ghost-muted"}
          aria-pressed={status === "pending"}
          onClick={() => {
            setStatus("pending");
            setKind("");
            setScope("");
          }}
        >
          <InboxIcon />
          {gt("Inbox")}
          <span className="tabular-nums">{pending}</span>
        </Button>
        <Button
          variant={status === "active" ? "secondary" : "ghost-muted"}
          aria-pressed={status === "active"}
          onClick={() => {
            setStatus("active");
            setKind("");
            setScope("");
          }}
        >
          {gt("Active")}
        </Button>
        <div className="ms-auto flex shrink-0 items-center gap-2">
          {unbound.length > 0 && (
            <Button
              variant="outline"
              disabled={disabled}
              aria-label={gt("Bind project")}
              title={gt("Bind project")}
              onClick={() => open("bind")}
            >
              <LinkIcon />
              <span className="hidden @2xl:inline">{gt("Bind project")}</span>
            </Button>
          )}
          <Button
            disabled={disabled}
            aria-label={gt("New memory")}
            title={gt("New memory")}
            onClick={() => open(null)}
          >
            <PlusIcon />
            <span className="hidden @2xl:inline">{gt("New memory")}</span>
          </Button>
        </div>
      </div>
      <div className="grid min-w-0 grid-cols-2 gap-2 @lg:grid-cols-[2fr_1fr_1fr]">
        <div className="col-span-2 min-w-0 @lg:col-span-1">
          <Picker
            label={gt("Project")}
            value={scope}
            choices={[{ value: "", label: gt("All projects") }, ...scopes]}
            onChange={setScope}
          />
        </div>
        <Picker
          label={gt("Kind")}
          value={kind}
          choices={[
            { value: "", label: gt("All kinds") },
            { value: "rule", label: gt("Rule") },
            { value: "note", label: gt("Note") },
          ]}
          onChange={setKind}
        />
        <Picker
          label={gt("Status")}
          value={status}
          choices={[
            { value: "", label: gt("All statuses") },
            ...Object.entries(statuses).map(([value, label]) => ({ value, label })),
          ]}
          onChange={setStatus}
        />
      </div>
      <RuleBudget snapshot={snapshot} scope={scope} scopes={scopes} />
      {!canEdit ? (
        <p className="text-sm text-muted-foreground">{gt("Read only")}</p>
      ) : (
        (status === "pending" || !status) &&
        rows.some((item) => item.status === "pending") && (
          <div className="space-y-1.5 text-xs text-muted-foreground">
            <p>
              {gt(
                "“Always apply” sends a rule on every turn. “Save note” keeps it available for agents to search.",
              )}
            </p>
            <p className="hidden flex-wrap items-center gap-x-3 gap-y-1 @lg:pointer-fine:flex">
              <span>{gt("Click a suggestion, then press")}</span>
              {shortcuts.map(([keys, label]) => (
                <span key={label} className="inline-flex items-center gap-1">
                  <KbdGroup>
                    {keys.map((key) => (
                      <Kbd key={key}>{key}</Kbd>
                    ))}
                  </KbdGroup>
                  {label}
                </span>
              ))}
            </p>
            <p className="@lg:pointer-fine:hidden">
              {gt("Swipe right to save a note or left to dismiss.")}
            </p>
          </div>
        )
      )}
      {rows.length ? (
        <div className="space-y-2">
          {rows.map((entry) => (
            <MemoryRow
              // A new status remounts the row, clearing any swipe offset.
              key={`${entry.id}:${entry.status}`}
              entry={entry}
              scopes={scopes}
              status={status ? "" : statuses[entry.status]}
              disabled={disabled}
              edit={save}
              open={() => open(entry)}
            />
          ))}
        </div>
      ) : (
        <div className="rounded-xl border border-dashed py-12 text-center text-sm text-muted-foreground">
          {status === "pending" && !pending ? gt("Inbox empty") : gt("No matching memories")}
        </div>
      )}
      {editor &&
        canEdit &&
        (editor.target === "bind" ? (
          <BindProject {...dialog} unbound={unbound} />
        ) : (
          <MemoryEditor
            {...dialog}
            entry={editor.target}
            initialScope={scope}
            onReview={() => setError(null)}
          />
        ))}
    </>
  );
}
