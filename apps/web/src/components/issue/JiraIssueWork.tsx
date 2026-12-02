import type { EnvironmentId, JiraTicketWork } from "@t3tools/contracts";
import { MessageSquareIcon } from "lucide-react";
import { useGT } from "gt-react";

import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";
import { TicketDeployBadge } from "../threadTickets/ThreadTicketChips";
import { Button } from "../ui/button";

/** The release, chats and pull requests under a ticket's list row. */
export function JiraIssueWork({
  environmentId,
  ticketKey,
  work,
}: {
  environmentId: EnvironmentId;
  ticketKey: string;
  work: JiraTicketWork;
}) {
  const gt = useGT();
  const pullRequests = [...new Map(work.pullRequests.map((pr) => [pr.url, pr])).values()];
  if (
    work.release === null &&
    !work.deploy &&
    work.linkedChatCount === 0 &&
    pullRequests.length === 0
  )
    return null;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
      <div className="flex flex-wrap items-center gap-2">
        {work.linkedChatCount > 0 ? (
          <span
            className="inline-flex items-center gap-1"
            aria-label={gt("{count} linked chats", { count: work.linkedChatCount })}
          >
            <MessageSquareIcon aria-hidden className="size-3" />
            <span>{work.linkedChatCount}</span>
          </span>
        ) : null}
        {work.release === null ? null : (
          <span>{gt("Release {release}", { release: work.release })}</span>
        )}
        {work.deploy ? (
          <TicketDeployBadge
            environmentId={environmentId}
            ticketKey={ticketKey}
            deploy={work.deploy}
          />
        ) : null}
      </div>
      {pullRequests.length > 0 ? (
        <div className="flex min-w-0 flex-wrap items-center gap-1">
          {pullRequests.slice(0, 2).map((pr) => (
            <Button
              key={pr.url}
              size="xs"
              variant="ghost"
              title={pr.title ?? undefined}
              render={<a href={pr.url} target="_blank" rel="noopener noreferrer" />}
            >
              <PullRequestGlyph.pullRequest aria-hidden />
              <span className="max-w-60 truncate">
                {pr.number === undefined ? gt("Pull request") : `#${pr.number}`}
              </span>
            </Button>
          ))}
          {pullRequests.length > 2 ? <span>+{pullRequests.length - 2}</span> : null}
        </div>
      ) : null}
    </div>
  );
}
