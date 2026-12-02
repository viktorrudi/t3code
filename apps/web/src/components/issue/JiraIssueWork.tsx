import type {
  EnvironmentId,
  JiraDeliverySection,
  JiraTicketWork,
  JiraWorkPullRequest,
} from "@t3tools/contracts";
import { ChevronRightIcon, ExternalLinkIcon, MessageSquareIcon } from "lucide-react";
import { T, useGT } from "gt-react";

import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";
import { TicketDeployBadge } from "../threadTickets/ThreadTicketChips";
import { Collapsible, CollapsibleTrigger, CollapsiblePanel } from "../ui/collapsible";
import { Button } from "../ui/button";

export function JiraIssueWork({
  environmentId,
  ticketKey,
  work,
  extraPullRequests = [],
  compact = false,
}: {
  environmentId: EnvironmentId;
  ticketKey: string;
  work: JiraTicketWork;
  extraPullRequests?: readonly JiraWorkPullRequest[];
  compact?: boolean;
}) {
  const gt = useGT();
  const evidenceLabel = (state: JiraDeliverySection["main"]["state"]) =>
    state === "verified"
      ? gt("Verified")
      : state === "verified-later"
        ? gt("Verified through a later release")
        : state === "found"
          ? gt("Commits found on main")
          : state === "missing"
            ? gt("Missing commits")
            : state === "partial"
              ? gt("Partial coverage")
              : state === "stale"
                ? gt("Last observed evidence; current coverage is not verified")
                : state === "pending"
                  ? gt("No commits matched to this ticket")
                  : state === "release-only"
                    ? gt("Changes found only on the release")
                    : gt("Coverage unknown");
  const pullRequests = [
    ...new Map([...work.pullRequests, ...extraPullRequests].map((pr) => [pr.url, pr])).values(),
  ];
  if (
    compact &&
    work.release === null &&
    !work.deploy &&
    work.linkedChatCount === 0 &&
    pullRequests.length === 0
  )
    return null;
  return (
    <div
      className={
        compact
          ? "flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground"
          : "space-y-2"
      }
    >
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        {compact && work.linkedChatCount > 0 ? (
          <span
            className="inline-flex items-center gap-1"
            aria-label={gt("{count} linked chats", { count: work.linkedChatCount })}
          >
            <MessageSquareIcon aria-hidden className="size-3" />
            <span>{work.linkedChatCount}</span>
          </span>
        ) : null}
        {work.release === null ? (
          compact ? null : (
            <T>No local release assigned</T>
          )
        ) : (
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
      {!compact && work.delivery?.length ? (
        <Collapsible>
          <CollapsibleTrigger
            className="group/release-details"
            render={<Button size="xs" variant="ghost-muted" />}
          >
            <ChevronRightIcon
              aria-hidden
              className="size-3.5 group-aria-expanded/release-details:rotate-90"
            />
            <T>Release details</T>
          </CollapsibleTrigger>
          <CollapsiblePanel animate={false}>
            <div className="space-y-3 pt-2">
              {work.delivery
                .toSorted(
                  (a, b) => Number(b.release === work.release) - Number(a.release === work.release),
                )
                .map((section) => {
                  const stages = [
                    { key: "main", name: gt("Main"), mark: section.main },
                    ...(ticketKey.startsWith("RET-")
                      ? [{ key: "source", name: gt("Release"), mark: section.source }]
                      : []),
                    { key: "mirror", name: gt("Mirror"), mark: section.mirror },
                    ...Object.entries(section.environments)
                      .filter(([, mark]) => mark.revision)
                      .map(([env, mark]) => ({
                        key: env,
                        name: ticketKey.startsWith("DRSI-")
                          ? ({ DEV: "DEVL", QA: "TEST", UAT: "STAG" }[
                              env as "DEV" | "QA" | "UAT"
                            ] ?? env)
                          : env,
                        mark,
                      })),
                  ];
                  return (
                    <section key={section.release} className="rounded-md border border-border p-3">
                      <Collapsible defaultOpen={section.release === work.release}>
                        <h4 className="text-xs font-medium">
                          <CollapsibleTrigger
                            className="group/release-proof"
                            render={<Button size="xs" variant="ghost-muted" />}
                          >
                            <ChevronRightIcon
                              aria-hidden
                              className="size-3.5 group-aria-expanded/release-proof:rotate-90"
                            />
                            {gt("Release {release}", { release: section.release })}
                          </CollapsibleTrigger>
                        </h4>
                        <CollapsiblePanel animate={false}>
                          <dl className="space-y-2 pt-2">
                            {stages.map(({ key, name, mark }) => (
                              <div
                                key={key}
                                className="grid grid-cols-[4rem_minmax(0,1fr)_auto] items-start gap-x-3 text-xs"
                              >
                                <dt className="text-muted-foreground">
                                  {name}
                                  {mark.occupantRelease ? (
                                    <span className="block font-mono text-2xs">
                                      {mark.occupantRelease}
                                    </span>
                                  ) : null}
                                </dt>
                                <dd className="min-w-0">
                                  <span className="block text-muted-foreground">
                                    {evidenceLabel(mark.state)}
                                  </span>
                                  {mark.revision ? (
                                    <span className="mt-0.5 block font-mono text-2xs text-muted-foreground">
                                      {mark.revision.slice(0, 8)}
                                      {mark.covered === undefined
                                        ? ""
                                        : ` · ${mark.covered}/${mark.expected}`}
                                    </span>
                                  ) : null}
                                </dd>
                                <dd>
                                  {mark.url ? (
                                    <Button
                                      size="icon-xs"
                                      variant="ghost"
                                      aria-label={gt("Run")}
                                      render={
                                        <a
                                          href={mark.url}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                        />
                                      }
                                    >
                                      <ExternalLinkIcon aria-hidden className="size-3" />
                                    </Button>
                                  ) : null}
                                </dd>
                              </div>
                            ))}
                          </dl>
                        </CollapsiblePanel>
                      </Collapsible>
                    </section>
                  );
                })}
            </div>
          </CollapsiblePanel>
        </Collapsible>
      ) : null}
      {!compact && work.fixVersions.length > 0 ? (
        <p className="text-xs text-muted-foreground">
          {gt("Jira Fix Version: {versions}", { versions: work.fixVersions.join(", ") })}
        </p>
      ) : null}
      {pullRequests.length > 0 ? (
        <div
          className={
            compact
              ? "flex min-w-0 flex-wrap items-center gap-1"
              : "flex min-w-0 flex-col items-start gap-1"
          }
        >
          {pullRequests.slice(0, compact ? 2 : undefined).map((pr) => (
            <Button
              key={pr.url}
              size="xs"
              variant={compact ? "ghost" : "outline"}
              title={pr.title ?? undefined}
              render={<a href={pr.url} target="_blank" rel="noopener noreferrer" />}
            >
              <PullRequestGlyph.pullRequest aria-hidden />
              <span className="max-w-60 truncate">
                {compact
                  ? pr.number === undefined
                    ? gt("Pull request")
                    : `#${pr.number}`
                  : (pr.title ??
                    (pr.number === undefined
                      ? gt("Pull request")
                      : gt("Pull request #{number}", { number: pr.number })))}
              </span>
            </Button>
          ))}
          {compact && pullRequests.length > 2 ? <span>+{pullRequests.length - 2}</span> : null}
        </div>
      ) : null}
    </div>
  );
}
