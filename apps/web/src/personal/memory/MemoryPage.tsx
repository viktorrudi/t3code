import { useAtomValue } from "@effect/atom-react";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationReadScope,
  MemoryError,
  resolveEnvironmentMachineKind,
  type EnvironmentId,
  type MemoryEdit,
  type MemoryEntry,
  type MemorySnapshot,
  type MemoryStatus,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { Link } from "@tanstack/react-router";
import { useGT, useLocale } from "gt-react";
import { BrainIcon, GitCommitHorizontalIcon, InboxIcon, LinkIcon, PlusIcon } from "lucide-react";
import { useState } from "react";
import { EnvironmentMachineIcon } from "~/components/EnvironmentMachineIcon";
import { WorkspacePageContainer } from "~/components/WorkspacePageContainer";
import { WorkspacePageHeader } from "~/components/WorkspacePageHeader";
import { toastManager } from "~/components/ui/toast";
import { Button } from "~/components/ui/button";
import { SidebarInset } from "~/components/ui/sidebar";
import { isElectron } from "~/env";
import { useProjects } from "~/state/entities";
import { useEnvironments, usePrimaryEnvironmentId } from "~/state/environments";
import { editMemory, memorySnapshot } from "~/state/memory";
import { formatEnvironmentQueryError, useEnvironmentQuery } from "~/state/query";
import { useEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { Picker, RuleBudget, useMemoryProjects } from "./MemoryControls";
import { BindProject, MemoryEditor } from "./MemoryDialogs";
import { MemoryRow } from "./MemoryRow";
import { filterByScope } from "./memory.logic";

const isMemoryError = Schema.is(MemoryError);

export function MemoryPage() {
  const gt = useGT();
  const { environments } = useEnvironments();
  const primary = usePrimaryEnvironmentId();
  const [selected, setSelected] = useState<EnvironmentId | null>(null);
  const environment =
    environments.find((item) => item.environmentId === (selected ?? primary)) ?? environments[0];
  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <WorkspacePageHeader electron={isElectron}>
        <BrainIcon className="size-4 shrink-0 text-muted-foreground" />
        <h1 className="truncate text-sm font-medium">
          {gt("Memory", { $context: "shared agent decisions" })}
        </h1>
        {environment && (
          <div
            className="ml-auto w-52 min-w-0 max-w-3/5 [-webkit-app-region:no-drag]"
            data-workspace-titlebar-controls
          >
            <Picker<EnvironmentId>
              label={gt("Environment")}
              value={environment.environmentId}
              onChange={setSelected}
              choices={environments.map((item) => ({
                value: item.environmentId,
                label: item.label,
                icon: (
                  <EnvironmentMachineIcon kind={resolveEnvironmentMachineKind(item.serverConfig)} />
                ),
              }))}
            />
          </div>
        )}
      </WorkspacePageHeader>
      <div className="topbar-scroll-fade min-h-0 flex-1 overflow-y-auto">
        <WorkspacePageContainer className="@container gap-4">
          {environment && environment.connection.phase === "connected" ? (
            <EnvironmentMemory
              key={environment.environmentId}
              environmentId={environment.environmentId}
            />
          ) : (
            <p className="text-sm text-muted-foreground">{gt("Offline")}</p>
          )}
        </WorkspacePageContainer>
      </div>
    </SidebarInset>
  );
}

function EnvironmentMemory({ environmentId }: { environmentId: EnvironmentId }) {
  const gt = useGT();
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const canEdit = useAtomValue(editMemory.permissionAtom(environmentId));
  const query = useEnvironmentQuery(canRead ? memorySnapshot({ environmentId, input: {} }) : null);
  const snapshot = query.data;
  if (!canRead) return <p>{gt("You don’t have permission to read memory.")}</p>;
  if (query.error)
    return (
      <div role="alert" className="space-y-2 text-sm">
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
        <p>{snapshot.problem ?? gt("Memory store unavailable")}</p>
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
      refresh={query.refresh}
    />
  );
}

function SyncLine({ snapshot }: { snapshot: MemorySnapshot }) {
  const gt = useGT();
  const locale = useLocale();
  const { sync } = snapshot;
  return (
    <div className="space-y-1 wrap-anywhere text-xs text-muted-foreground">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span>{snapshot.machine}</span>
        <span className="inline-flex items-center gap-1 font-mono">
          <GitCommitHorizontalIcon className="size-3.5" />
          {sync?.revision ?? "…"}
        </span>
        <span>
          {sync?.hubExchangedAt
            ? gt("Last hub sync {time}", {
                time: new Date(sync.hubExchangedAt).toLocaleString(locale),
              })
            : gt("No hub sync recorded")}
        </span>
        {sync && (sync.pendingChanges > 0 || sync.ahead > 0) && (
          <span className="text-warning-foreground">
            {gt("Pending changes: {files} · Unsent commits: {commits}", {
              files: sync.pendingChanges,
              commits: sync.ahead,
            })}
          </span>
        )}
      </div>
      {sync?.blocked != null && (
        <p role="alert" className="text-destructive-foreground">
          {gt("Sync blocked")} · {sync.blocked}
        </p>
      )}
      {snapshot.invalid.map((item) => (
        <p key={item.path} className="text-warning-foreground">
          {item.path} · {item.problem}
        </p>
      ))}
    </div>
  );
}

type Editor = { revision: string; target: "bind" | MemoryEntry | null };

function MemoryList({
  environmentId,
  live,
  canEdit,
  refresh,
}: {
  environmentId: EnvironmentId;
  live: MemorySnapshot;
  canEdit: boolean;
  refresh: () => void;
}) {
  const gt = useGT();
  const projects = useProjects();
  const run = useAtomCommand(editMemory, { reportFailure: false });
  const [saved, setSaved] = useState<{ base: MemorySnapshot; result: MemorySnapshot } | null>(null);
  // The edit response can arrive before the next stream snapshot.
  const snapshot = saved?.base === live ? saved.result : live;
  const { scopes, unbound } = useMemoryProjects(
    snapshot.projects,
    projects.filter(
      (item) => item.environmentId === environmentId && !item.archivedAt && !item.isScratch,
    ),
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
    setEditor({ target, revision: snapshot.revision });
  };
  const close = () => {
    setError(null);
    setEditor(null);
  };
  async function save(edit: MemoryEdit) {
    if (busy || !canEdit) return;
    setBusy(true);
    setError(null);
    const result = await run({
      environmentId,
      input: { expectedRevision: editor?.revision ?? snapshot.revision, edit },
    });
    setBusy(false);
    if (result._tag === "Failure") {
      const failure = squashAtomCommandFailure(result);
      let message: string;
      if (isMemoryError(failure) && failure.reason === "conflict") {
        refresh();
        message = gt("Memory changed. Review the latest version before trying again.");
      } else if (isMemoryError(failure) && failure.reason === "budget") {
        message = gt("Retire a rule or turn it into a note to make room.");
      } else message = formatEnvironmentQueryError(result.cause);
      if (editor) setError(message);
      else toastManager.add({ type: "error", title: message });
      return;
    }
    setSaved({ base: live, result: result.value });
    close();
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
  }
  const disabled = busy || !canEdit;
  const dialog = { snapshot, scopes, busy, error, onClose: close, save };
  return (
    <>
      <SyncLine snapshot={snapshot} />
      <div className="flex flex-wrap items-center gap-2">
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
        <div className="flex flex-wrap items-center gap-2 @lg:ml-auto">
          {unbound.length > 0 && (
            <Button variant="outline" disabled={disabled} onClick={() => open("bind")}>
              <LinkIcon />
              {gt("Bind project")}
            </Button>
          )}
          <Button disabled={disabled} onClick={() => open(null)}>
            <PlusIcon />
            {gt("New memory")}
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
          <div className="space-y-1 text-xs text-muted-foreground">
            <p className="text-sm text-foreground">
              {gt(
                "“Always apply” sends a rule on every turn. “Save note” keeps it available for agents to search.",
              )}
            </p>
            <p className="pointer-coarse:hidden">
              {gt(
                "Focus a suggestion · ↑ ↓ navigate · A always apply · N save note · D dismiss · E edit",
              )}
            </p>
            <p className="pointer-fine:hidden">
              {gt("Swipe right to save a note or left to dismiss.")}
            </p>
          </div>
        )
      )}
      {rows.length ? (
        <div className="space-y-3">
          {rows.map((entry) => (
            <MemoryRow
              key={entry.id}
              entry={entry}
              scopes={scopes}
              status={statuses[entry.status]}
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
          <MemoryEditor {...dialog} entry={editor.target} initialScope={scope} />
        ))}
    </>
  );
}
