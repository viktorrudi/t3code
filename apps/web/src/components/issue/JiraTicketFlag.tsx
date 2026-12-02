import { jiraTicketFlag } from "@t3tools/client-runtime/thread-jira-tickets";
import type { ComponentType } from "react";

import { cn } from "~/lib/utils";

import { IssueGlyph } from "./issuePresentation";

/** The country flag before a Jira key; nothing for projects without one. */
export function JiraTicketFlag({ issue }: { issue: { tracker: string; key: string } }) {
  const flag = jiraTicketFlag(issue);
  return flag ? (
    <span aria-hidden className="me-1 font-sans">
      {flag}
    </span>
  ) : null;
}

/** The mark that leads a ticket key: its country flag, or the issue icon when it has none. */
export function TicketGlyph({
  flag,
  Icon = IssueGlyph.issue,
  className,
}: {
  flag: string | undefined;
  Icon?: ComponentType<{ className?: string; "aria-hidden"?: boolean }>;
  className?: string | undefined;
}) {
  return flag ? (
    <span aria-hidden className="shrink-0 text-xs leading-none">
      {flag}
    </span>
  ) : (
    <Icon aria-hidden className={cn("shrink-0", className)} />
  );
}
