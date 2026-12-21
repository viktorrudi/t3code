import type { MemoryEdit, MemoryEntry, MemoryKind } from "@t3tools/contracts";
import { useGT } from "gt-react";
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  NotebookPenIcon,
  PencilIcon,
  PinIcon,
  Undo2Icon,
} from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "~/components/ui/button";
import { ChoiceLabel, Picker, type Choice } from "./MemoryControls";
import { scopeFor, swipeDecision } from "./memory.logic";

export function MemoryRow({
  entry,
  scopes,
  disabled,
  status,
  edit,
  open,
}: {
  entry: MemoryEntry;
  scopes: readonly Choice[];
  disabled: boolean;
  status: string;
  edit: (edit: MemoryEdit) => void;
  open: () => void;
}) {
  const gt = useGT();
  const start = useRef<{ x: number; y: number } | null>(null);
  const [selected, setSelected] = useState("");
  const suggested = scopes.find((item) => item.value === scopeFor(entry));
  const scope = suggested ?? scopes.find((item) => item.value === selected);
  const pending = entry.status === "pending";
  const decide = (action: MemoryKind | "dismiss") => {
    if (disabled || !pending) return;
    if (action === "dismiss") edit({ type: "dismiss", id: entry.id });
    else if (scope) edit({ type: "accept", id: entry.id, kind: action, scope: scope.value });
  };
  const saved = entry.status === "active" || entry.status === "retired";
  const active = entry.status === "active";
  const actionLabel = active ? gt("Retire") : gt("Restore");
  const toggleRetired = () =>
    edit({ type: "update", id: entry.id, status: active ? "retired" : "active" });
  const rule = entry.kind === "rule";
  return (
    <article
      tabIndex={pending ? 0 : undefined}
      className="flex flex-col gap-2 rounded-xl border bg-card p-4 text-sm outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      onKeyDown={(event) => {
        if (
          !pending ||
          event.defaultPrevented ||
          (event.target instanceof Element &&
            Boolean(event.target.closest('[role="combobox"], [role="listbox"]'))) ||
          disabled ||
          event.repeat ||
          event.metaKey ||
          event.altKey ||
          event.ctrlKey ||
          event.shiftKey
        )
          return;
        const key = event.key.toLowerCase();
        const row = event.currentTarget;
        const next = row.nextElementSibling;
        const previous = row.previousElementSibling;
        if (key === "arrowdown" || key === "arrowup") {
          const target = key === "arrowdown" ? next : previous;
          if (target instanceof HTMLElement) {
            event.preventDefault();
            target.focus();
          }
          return;
        }
        if (key === "e") {
          event.preventDefault();
          open();
          return;
        }
        if (key !== "a" && key !== "n" && key !== "d") return;
        event.preventDefault();
        const target = next ?? previous;
        if (target instanceof HTMLElement && (scope || key === "d")) target.focus();
        decide(key === "a" ? "rule" : key === "n" ? "note" : "dismiss");
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground [&_svg]:size-3.5">
          {pending && !suggested ? (
            <Picker
              label={gt("Choose a project")}
              value={selected}
              choices={scopes}
              onChange={setSelected}
            />
          ) : suggested ? (
            <ChoiceLabel choice={suggested} />
          ) : (
            (scopeFor(entry) ?? gt("Choose a project"))
          )}
          <span className="inline-flex items-center gap-1">
            {rule ? <PinIcon /> : <NotebookPenIcon />}
            {rule ? gt("Rule") : gt("Note")}
          </span>
          <span>{status}</span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Button
            size="icon-sm"
            variant="ghost-muted"
            disabled={disabled}
            aria-label={gt("Edit")}
            onClick={open}
          >
            <PencilIcon />
          </Button>
          {saved && (
            <div className="hidden @lg:block">
              <Button
                size="icon-sm"
                variant="ghost-muted"
                disabled={disabled}
                aria-label={actionLabel}
                title={actionLabel}
                onClick={toggleRetired}
              >
                {active ? <ArchiveIcon /> : <ArchiveRestoreIcon />}
              </Button>
            </div>
          )}
        </div>
      </div>
      <div
        className="touch-pan-y touch-pinch-zoom space-y-1 wrap-anywhere"
        onTouchStart={(event) => {
          const touch = event.touches[0];
          start.current =
            pending && !disabled && touch && event.touches.length === 1
              ? { x: touch.clientX, y: touch.clientY }
              : null;
        }}
        onTouchCancel={() => {
          start.current = null;
        }}
        onTouchEnd={(event) => {
          const touch = event.changedTouches[0];
          const origin = start.current;
          start.current = null;
          if (
            !touch ||
            !origin ||
            event.touches.length ||
            window.getSelection()?.isCollapsed === false
          )
            return;
          const action = swipeDecision(touch.clientX - origin.x, touch.clientY - origin.y);
          if (action) decide(action);
        }}
      >
        <p className="whitespace-pre-wrap leading-relaxed">{entry.text}</p>
        {entry.why && <p className="text-muted-foreground">{entry.why}</p>}
        {(entry.until || entry.revisit) && (
          <p className="text-xs text-warning-foreground">
            {[gt("Review"), entry.until, entry.revisit].filter(Boolean).join(" · ")}
          </p>
        )}
        <p className="text-xs text-muted-foreground">
          {[
            entry.source,
            entry.updated,
            ...(entry.machines ?? []),
            ...(entry.providers ?? []),
            entry.evidence,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </div>
      {saved ? (
        <div className="pt-1 @lg:hidden">
          <Button size="sm" variant="ghost-muted" disabled={disabled} onClick={toggleRetired}>
            {actionLabel}
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2 pt-1">
          {pending ? (
            <>
              <Button
                size="sm-multiline"
                disabled={disabled || !scope}
                variant={rule ? "default" : "outline"}
                aria-keyshortcuts="A"
                onClick={() => decide("rule")}
              >
                {gt("Always apply")}
              </Button>
              <Button
                size="sm-multiline"
                variant={rule ? "outline" : "default"}
                disabled={disabled || !scope}
                aria-keyshortcuts="N"
                onClick={() => decide("note")}
              >
                {gt("Save note")}
              </Button>
              <Button
                size="sm"
                variant="ghost-muted"
                disabled={disabled}
                aria-keyshortcuts="D"
                onClick={() => decide("dismiss")}
              >
                {gt("Dismiss")}
              </Button>
            </>
          ) : (
            <Button
              size="sm"
              variant="outline"
              disabled={disabled}
              onClick={() => edit({ type: "reopen", id: entry.id })}
            >
              <Undo2Icon />
              {gt("Reopen")}
            </Button>
          )}
        </div>
      )}
    </article>
  );
}
