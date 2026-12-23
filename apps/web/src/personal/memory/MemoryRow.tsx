import type { MemoryEdit, MemoryEntry, MemoryKind } from "@t3tools/contracts";
import { useGT } from "gt-react";
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  EllipsisIcon,
  NotebookPenIcon,
  PencilIcon,
  PinIcon,
  Undo2Icon,
  XIcon,
} from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "~/components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "~/components/ui/menu";
import { toastManager } from "~/components/ui/toast";
import { cn } from "~/lib/utils";
import { ChoiceLabel, Picker, type Choice } from "./MemoryControls";
import { MemorySource } from "./MemorySource";
import {
  SWIPE_COMMIT_DISTANCE,
  scopeFor,
  swipeAxis,
  swipeDecision,
} from "@t3tools/client-runtime/memory";

type SwipeAction = "note" | "dismiss";
type Gesture = { x: number; y: number; dx: number; dy: number; axis: "x" | "y" | null };

// Wide layouts with a mouse get inline buttons and shortcuts; touch and narrow layouts get
// swipes and one menu.
const DESKTOP = "hidden @lg:pointer-fine:flex";
const COMPACT = "@lg:pointer-fine:hidden";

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
  edit: (edit: MemoryEdit) => Promise<boolean>;
  open: () => void;
}) {
  const gt = useGT();
  const card = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const [swipe, setSwipe] = useState<{ action: SwipeAction; armed: boolean } | null>(null);
  const [selected, setSelected] = useState("");
  const suggested = scopes.find((item) => item.value === scopeFor(entry));
  const scope = suggested ?? scopes.find((item) => item.value === selected);
  const pending = entry.status === "pending";
  const active = entry.status === "active";
  const saved = active || entry.status === "retired";
  const rule = entry.kind === "rule";
  const retireLabel = active ? gt("Retire") : gt("Restore");

  const decide = (action: MemoryKind | "dismiss") => {
    if (disabled || !pending) return Promise.resolve(false);
    if (action === "dismiss") return edit({ type: "dismiss", id: entry.id });
    if (!scope) return Promise.resolve(false);
    return edit({ type: "accept", id: entry.id, kind: action, scope: scope.value });
  };
  const toggleRetired = () =>
    void edit({ type: "update", id: entry.id, status: active ? "retired" : "active" });
  const reopen = () => void edit({ type: "reopen", id: entry.id });

  const slide = (offset: number, animate: boolean) => {
    const element = card.current;
    if (!element) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    element.style.transition = animate && !still ? "transform 180ms ease-out" : "";
    element.style.transform = offset ? `translateX(${offset}px)` : "";
  };
  const settle = () => {
    gesture.current = null;
    setSwipe(null);
    slide(0, true);
  };
  const commit = async (action: SwipeAction) => {
    const width = card.current?.offsetWidth ?? 0;
    slide(action === "note" ? width : -width, true);
    // On success the row leaves the list or remounts under its new status.
    if (!(await decide(action))) {
      setSwipe(null);
      slide(0, true);
      return;
    }
    toastManager.add(
      action === "note"
        ? { type: "success", title: gt("Saved as note") }
        : {
            type: "success",
            title: gt("Dismissed"),
            actionProps: { children: gt("Undo"), onClick: reopen },
          },
    );
  };

  return (
    <article
      tabIndex={pending ? 0 : undefined}
      className="group relative touch-pan-y touch-pinch-zoom overflow-hidden rounded-xl outline-none"
      onTouchStart={(event) => {
        if (event.touches.length !== 1) {
          settle();
          return;
        }
        const touch = event.touches[0];
        gesture.current =
          pending &&
          !disabled &&
          touch &&
          !(
            event.target instanceof Element &&
            event.target.closest('button, a, summary, input, textarea, [role="combobox"]')
          )
            ? { x: touch.clientX, y: touch.clientY, dx: 0, dy: 0, axis: null }
            : null;
      }}
      onTouchMove={(event) => {
        const current = gesture.current;
        const touch = event.touches[0];
        if (!current) return;
        if (!touch || event.touches.length !== 1) {
          settle();
          return;
        }
        current.dx = touch.clientX - current.x;
        current.dy = touch.clientY - current.y;
        if (!current.axis) current.axis = swipeAxis(current.dx, current.dy);
        if (current.axis === "y") {
          gesture.current = null;
          return;
        }
        if (current.axis !== "x") return;
        const action = current.dx < 0 ? "dismiss" : "note";
        // A note needs a destination; without one the card only resists.
        const allowed = action === "dismiss" || Boolean(scope);
        const armed = allowed && Math.abs(current.dx) >= SWIPE_COMMIT_DISTANCE;
        slide(allowed ? current.dx : Math.min(current.dx, SWIPE_COMMIT_DISTANCE), false);
        if (swipe?.action !== action || swipe.armed !== armed) {
          if (armed && "vibrate" in navigator) navigator.vibrate(8);
          setSwipe({ action, armed });
        }
      }}
      onTouchCancel={settle}
      onTouchEnd={(event) => {
        const current = gesture.current;
        gesture.current = null;
        if (!current || current.axis !== "x") return;
        const action = swipeDecision(current.dx, current.dy);
        if (
          !action ||
          event.touches.length ||
          (action === "note" && !scope) ||
          window.getSelection()?.isCollapsed === false
        ) {
          settle();
          return;
        }
        void commit(action);
      }}
      onKeyDown={(event) => {
        if (
          !pending ||
          event.defaultPrevented ||
          event.target !== event.currentTarget ||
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
        void decide(key === "a" ? "rule" : key === "n" ? "note" : "dismiss");
      }}
    >
      {swipe && (
        <div
          aria-hidden
          className={cn(
            "absolute inset-0 flex items-center rounded-xl text-sm font-medium transition-colors motion-reduce:transition-none",
            swipe.action === "note" ? "justify-start" : "justify-end",
            !swipe.armed
              ? "bg-muted text-muted-foreground"
              : swipe.action === "note"
                ? "bg-primary text-primary-foreground"
                : "bg-destructive text-white",
          )}
        >
          <div className="flex w-24 flex-col items-center gap-1 px-1 text-center text-xs wrap-anywhere">
            {swipe.action === "note" ? (
              <NotebookPenIcon className="size-4" />
            ) : (
              <XIcon className="size-4" />
            )}
            {swipe.action === "note"
              ? scope
                ? gt("Save note")
                : gt("Choose a project")
              : gt("Dismiss")}
          </div>
        </div>
      )}
      <div
        ref={card}
        className="relative flex flex-col gap-2 rounded-xl border bg-card px-3.5 py-3 text-sm group-focus-visible:ring-2 group-focus-visible:ring-ring group-focus-visible:ring-inset pointer-fine:group-focus:border-ring @lg:px-4"
      >
        <header className="flex min-h-7 items-center gap-2">
          <div className="flex min-w-0 flex-1 items-center gap-x-3 text-xs text-muted-foreground [&_svg]:size-3.5">
            {pending && !suggested ? (
              <div className="w-56 max-w-full min-w-0">
                <Picker
                  label={gt("Choose a project")}
                  value={selected}
                  choices={scopes}
                  onChange={setSelected}
                  size="xs"
                />
              </div>
            ) : (
              <span className="min-w-0">
                {suggested ? (
                  <ChoiceLabel choice={suggested} />
                ) : (
                  (scopeFor(entry) ?? gt("Choose a project"))
                )}
              </span>
            )}
            <span className="inline-flex shrink-0 items-center gap-1">
              {rule ? <PinIcon /> : <NotebookPenIcon />}
              {rule ? gt("Rule") : gt("Note")}
            </span>
            {status && <span className="shrink-0">{status}</span>}
          </div>
          <div className={cn("shrink-0 items-center gap-0.5", DESKTOP)}>
            <Button
              size="icon-xs"
              variant="ghost-muted"
              disabled={disabled}
              aria-label={gt("Edit")}
              title={gt("Edit")}
              aria-keyshortcuts={pending ? "E" : undefined}
              onClick={open}
            >
              <PencilIcon />
            </Button>
            {saved && (
              <Button
                size="icon-xs"
                variant="ghost-muted"
                disabled={disabled}
                aria-label={retireLabel}
                title={retireLabel}
                onClick={toggleRetired}
              >
                {active ? <ArchiveIcon /> : <ArchiveRestoreIcon />}
              </Button>
            )}
          </div>
          <div className={cn("-me-1.5 shrink-0", COMPACT)}>
            <Menu>
              <MenuTrigger
                render={
                  <Button
                    size="icon-xs"
                    variant="ghost-muted"
                    disabled={disabled}
                    aria-label={gt("Actions")}
                  />
                }
              >
                <EllipsisIcon />
              </MenuTrigger>
              <MenuPopup align="end">
                {pending && (
                  <>
                    <MenuItem density="touch" disabled={!scope} onClick={() => void decide("rule")}>
                      <PinIcon />
                      {gt("Always apply")}
                    </MenuItem>
                    <MenuItem density="touch" disabled={!scope} onClick={() => void decide("note")}>
                      <NotebookPenIcon />
                      {gt("Save note")}
                    </MenuItem>
                  </>
                )}
                <MenuItem density="touch" onClick={open}>
                  <PencilIcon />
                  {gt("Edit")}
                </MenuItem>
                {saved && (
                  <MenuItem density="touch" onClick={toggleRetired}>
                    {active ? <ArchiveIcon /> : <ArchiveRestoreIcon />}
                    {retireLabel}
                  </MenuItem>
                )}
                {entry.status === "dismissed" && (
                  <MenuItem density="touch" onClick={reopen}>
                    <Undo2Icon />
                    {gt("Reopen")}
                  </MenuItem>
                )}
                {pending && (
                  <>
                    <MenuSeparator />
                    <MenuItem density="touch" onClick={() => void decide("dismiss")}>
                      <XIcon />
                      {gt("Dismiss")}
                    </MenuItem>
                  </>
                )}
              </MenuPopup>
            </Menu>
          </div>
        </header>
        <div className="space-y-1 wrap-anywhere">
          <p className="whitespace-pre-wrap leading-relaxed text-foreground">{entry.text}</p>
          {entry.why && <p className="leading-relaxed text-muted-foreground">{entry.why}</p>}
          {(entry.until || entry.revisit) && (
            <p className="text-xs text-warning-foreground">
              {[gt("Review"), entry.until, entry.revisit].filter(Boolean).join(" · ")}
            </p>
          )}
        </div>
        <footer className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <MemorySource entry={entry} />
          {pending ? (
            <div
              className={cn("ms-auto min-w-0 flex-wrap items-center justify-end gap-2", DESKTOP)}
            >
              <Button
                size="sm"
                variant="ghost-muted"
                disabled={disabled}
                aria-keyshortcuts="D"
                onClick={() => void decide("dismiss")}
              >
                {gt("Dismiss")}
              </Button>
              <Button
                size="sm"
                variant={rule ? "outline" : "default"}
                disabled={disabled || !scope}
                aria-keyshortcuts="N"
                onClick={() => void decide("note")}
              >
                {gt("Save note")}
              </Button>
              <Button
                size="sm"
                variant={rule ? "default" : "outline"}
                disabled={disabled || !scope}
                aria-keyshortcuts="A"
                onClick={() => void decide("rule")}
              >
                {gt("Always apply")}
              </Button>
            </div>
          ) : entry.status === "dismissed" ? (
            <div className={cn("ms-auto shrink-0", DESKTOP)}>
              <Button size="sm" variant="outline" disabled={disabled} onClick={reopen}>
                <Undo2Icon />
                {gt("Reopen")}
              </Button>
            </div>
          ) : null}
        </footer>
      </div>
    </article>
  );
}
