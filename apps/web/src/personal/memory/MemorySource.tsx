import { Link } from "@tanstack/react-router";
import type { MemoryEntry } from "@t3tools/contracts";
import { parseThreadLinkHref } from "@t3tools/shared/threadLinks";
import { useGT, useLocale } from "gt-react";
import { MessageSquareIcon } from "lucide-react";
import { Tooltip, TooltipTrigger, TooltipPopup } from "~/components/ui/tooltip";
import { useNowMinute } from "~/hooks/useNowMinute";
import { useQuietThreadShell } from "~/state/entities";
import { buildThreadRouteParams } from "~/threadRoutes";
import { memoryDate } from "./memory.logic";

export function MemorySource({ entry }: { entry: MemoryEntry }) {
  const gt = useGT();
  const locale = useLocale();
  const today = useNowMinute().slice(0, 10);
  const evidenceLink = entry.evidence && parseThreadLinkHref(entry.evidence);
  const thread =
    entry.sourceThread ??
    (evidenceLink && evidenceLink.environmentId
      ? { environmentId: evidenceLink.environmentId, threadId: evidenceLink.threadId }
      : null);
  const shell = useQuietThreadShell(thread);
  const source = {
    user: gt("You"),
    agent: gt("Agent"),
    "import-claude": "Claude",
    "import-codex": "Codex",
    dream: gt("Dream"),
  }[entry.source];
  const date = memoryDate(entry.updated, today, locale);
  return (
    <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1 text-xs text-muted-foreground">
      <span>{source}</span>
      <span aria-hidden>·</span>
      <Tooltip>
        <TooltipTrigger render={<time dateTime={entry.updated} tabIndex={0} />}>
          {date.label}
        </TooltipTrigger>
        <TooltipPopup>{date.full}</TooltipPopup>
      </Tooltip>
      {thread && (
        <Link
          className="inline-flex max-w-full min-w-0 items-center gap-1 hover:underline"
          to="/$environmentId/$threadId"
          params={buildThreadRouteParams(thread)}
        >
          <MessageSquareIcon className="size-3 shrink-0" />
          <span className="truncate">{shell?.title ?? gt("Open thread")}</span>
        </Link>
      )}
      {entry.evidence && !(evidenceLink && evidenceLink.environmentId) && (
        <details className="min-w-0 open:basis-full">
          <summary className="cursor-pointer hover:text-foreground">{gt("Source")}</summary>
          <p className="mt-1 wrap-anywhere select-text">{entry.evidence}</p>
        </details>
      )}
      {entry.machines?.length || entry.providers?.length ? (
        <span className="wrap-anywhere">
          {[...(entry.machines ?? []), ...(entry.providers ?? [])].join(" · ")}
        </span>
      ) : null}
    </div>
  );
}
