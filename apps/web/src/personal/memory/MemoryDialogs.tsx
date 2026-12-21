import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type {
  MemoryDomain,
  MemoryEdit,
  MemoryEntry,
  MemoryKind,
  MemorySnapshot,
} from "@t3tools/contracts";
import { MemoryProjectSlug } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { useState, type ReactNode } from "react";
import { ProjectFavicon } from "~/components/ProjectFavicon";
import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";
import { Textarea } from "~/components/ui/textarea";
import { bindingKey, Picker, RuleBudget, type Choice } from "./MemoryControls";
import { projectScope, scopeFor } from "./memory.logic";

const isProjectSlug = Schema.is(MemoryProjectSlug);

interface EditorProps {
  snapshot: MemorySnapshot;
  scopes: readonly Choice[];
  error: string | null;
  busy: boolean;
  onClose: () => void;
  save: (edit: MemoryEdit) => void;
}

function EditorDialog({
  title,
  children,
  error,
  busy,
  onClose,
  edit,
  save,
}: Omit<EditorProps, "snapshot" | "scopes"> & {
  title: string;
  children: ReactNode;
  edit: MemoryEdit | null;
}) {
  const gt = useGT();
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <form
            id="memory-editor"
            className="flex flex-col gap-4 text-sm"
            onSubmit={(event) => {
              event.preventDefault();
              if (edit && !busy) save(edit);
            }}
          >
            {children}
          </form>
          {error && (
            <p role="alert" className="wrap-anywhere text-sm text-destructive-foreground">
              {error}
            </p>
          )}
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            {gt("Cancel")}
          </Button>
          <Button type="submit" form="memory-editor" disabled={busy || !edit}>
            {gt("Save")}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

export function MemoryEditor({
  entry,
  initialScope,
  snapshot,
  scopes,
  ...props
}: EditorProps & {
  entry: MemoryEntry | null;
  initialScope: string;
}) {
  const gt = useGT();
  const [scope, setScope] = useState(entry ? (scopeFor(entry) ?? "") : initialScope);
  const [kind, setKind] = useState<MemoryKind>(entry?.kind ?? "note");
  const [text, setText] = useState(entry?.text ?? "");
  const [why, setWhy] = useState(entry?.why ?? "");
  const [revisit, setRevisit] = useState(entry?.revisit ?? "");
  const [until, setUntil] = useState(entry?.until ?? "");
  const fields = { scope, kind, text: text.trim() };
  const edit: MemoryEdit | null =
    !fields.text || !scopes.some((item) => item.value === scope)
      ? null
      : entry
        ? {
            type: "update",
            id: entry.id,
            ...fields,
            why: why.trim() || null,
            revisit: revisit.trim() || null,
            until: until || null,
          }
        : { type: "create", ...fields, ...(why.trim() ? { why: why.trim() } : {}) };
  return (
    <EditorDialog {...props} title={entry ? gt("Edit memory") : gt("New memory")} edit={edit}>
      <Picker label={gt("Choose a project")} choices={scopes} value={scope} onChange={setScope} />
      <Picker<MemoryKind>
        label={gt("Kind")}
        choices={[
          { value: "rule", label: gt("Rule · always applied") },
          { value: "note", label: gt("Note · found by search") },
        ]}
        value={kind}
        onChange={setKind}
      />
      {kind === "rule" && <RuleBudget snapshot={snapshot} scopes={scopes} scope={scope} />}
      <label className="space-y-1">
        {gt("Decision")}
        <Textarea
          required
          maxLength={1000}
          rows={3}
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
      </label>
      <label className="space-y-1">
        {gt("Reason")}
        <Input maxLength={500} value={why} onChange={(event) => setWhy(event.target.value)} />
      </label>
      {entry && (
        <>
          <label className="space-y-1">
            {gt("Review when")}
            <Input
              maxLength={500}
              value={revisit}
              onChange={(event) => setRevisit(event.target.value)}
            />
          </label>
          <label className="space-y-1">
            {gt("Review date")}
            <Input type="date" value={until} onChange={(event) => setUntil(event.target.value)} />
          </label>
        </>
      )}
    </EditorDialog>
  );
}

export function BindProject({
  unbound,
  snapshot,
  scopes,
  ...props
}: EditorProps & {
  unbound: readonly EnvironmentProject[];
}) {
  const gt = useGT();
  const [id, setId] = useState(unbound[0] ? bindingKey(unbound[0]) : "");
  const [target, setTarget] = useState("");
  const [domain, setDomain] = useState<MemoryDomain>("personal");
  const [customSlug, setCustomSlug] = useState<string | null>(null);
  const project = unbound.find((item) => bindingKey(item) === id);
  const existing = snapshot.projects.find((item) => projectScope(item) === target);
  const slug =
    customSlug ??
    project?.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 64) ??
    "";
  const repository = project?.repositoryIdentity?.canonicalKey;
  const duplicate = !target && snapshot.projects.some((item) => item.slug === slug);
  const edit: MemoryEdit | null =
    !project || (target ? !existing : duplicate || !isProjectSlug(slug))
      ? null
      : {
          type: "bindProject",
          slug: existing?.slug ?? slug,
          title: existing?.title ?? project.title,
          domain: existing?.domain ?? domain,
          ...(repository ? { repository } : { projectTitle: project.title }),
        };
  return (
    <EditorDialog {...props} title={gt("Bind project")} edit={edit}>
      <div className="space-y-1">
        {gt("T3 project")}
        <Picker
          label={gt("T3 project")}
          choices={unbound.map((item) => ({
            value: bindingKey(item),
            label: item.title,
            icon: <ProjectFavicon project={item} className="size-4" />,
          }))}
          value={id}
          onChange={(next) => {
            setId(next);
            setCustomSlug(null);
          }}
        />
        <p className="wrap-anywhere text-xs text-muted-foreground">
          {repository ?? project?.title}
        </p>
      </div>
      <div className="space-y-1">
        {gt("Memory project")}
        <Picker
          label={gt("Memory project")}
          choices={[
            { value: "", label: gt("New memory project") },
            ...scopes.filter((item) => !item.value.endsWith("/_all")),
          ]}
          value={target}
          onChange={setTarget}
        />
      </div>
      {!target && (
        <>
          <Picker<MemoryDomain>
            label={gt("Domain")}
            choices={[
              { value: "personal", label: gt("Personal") },
              { value: "work", label: gt("Work") },
            ]}
            value={domain}
            onChange={setDomain}
          />
          <label className="space-y-1">
            {gt("Project slug")}
            <Input
              value={slug}
              required
              maxLength={64}
              onChange={(event) => setCustomSlug(event.target.value)}
            />
            <span className="text-xs text-muted-foreground">
              {duplicate
                ? gt("Choose the existing project or use a different slug.")
                : gt("Lowercase letters, digits and hyphens only.")}
            </span>
          </label>
        </>
      )}
    </EditorDialog>
  );
}
