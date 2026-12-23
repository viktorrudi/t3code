import { Link } from "@tanstack/react-router";
import type { MemoryEntry } from "@t3tools/contracts";
import { parseThreadLinkHref } from "@t3tools/shared/threadLinks";
import { useGT, useLocale } from "gt-react";
import { ChevronRightIcon, MessageSquareIcon } from "lucide-react";
import { Tooltip, TooltipTrigger, TooltipPopup } from "~/components/ui/tooltip";
import { useNowMinute } from "~/hooks/useNowMinute";
import { useQuietThreadShell } from "~/state/entities";
import { buildThreadRouteParams } from "~/threadRoutes";
import { memoryDate } from "@t3tools/client-runtime/memory";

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
  const machines = [...(entry.machines ?? []), ...(entry.providers ?? [])];
  return (
    <div className="flex min-w-0 flex-1 basis-48 flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted-foreground">
      <span>{source}</span>
      <span aria-hidden>·</span>
      <Tooltip>
        <TooltipTrigger render={<time dateTime={entry.updated} tabIndex={0} />}>
          {date.label}
        </TooltipTrigger>
        <TooltipPopup>{date.full}</TooltipPopup>
      </Tooltip>
      {machines.length > 0 && (
        <>
          <span aria-hidden>·</span>
          <span className="wrap-anywhere">{machines.join(" · ")}</span>
        </>
      )}
      {thread && (
        <>
          <span aria-hidden>·</span>
          <Link
            className="inline-flex max-w-full min-w-0 items-center gap-1 hover:text-foreground hover:underline"
            to="/$environmentId/$threadId"
            params={buildThreadRouteParams(thread)}
          >
            <MessageSquareIcon className="size-3 shrink-0" />
            <span className="truncate">{shell?.title ?? gt("Open thread")}</span>
          </Link>
        </>
      )}
      {entry.evidence && !(evidenceLink && evidenceLink.environmentId) && (
        <details className="group/source min-w-0 open:basis-full">
          <summary className="inline-flex cursor-pointer list-none items-center gap-0.5 hover:text-foreground [&::-webkit-details-marker]:hidden">
            <ChevronRightIcon className="size-3 shrink-0 transition-transform group-open/source:rotate-90" />
            {gt("Source")}
          </summary>
          <p className="mt-1 ms-3.5 wrap-anywhere whitespace-pre-wrap select-text">
            {entry.evidence}
          </p>
        </details>
      )}
    </div>
  );
}
