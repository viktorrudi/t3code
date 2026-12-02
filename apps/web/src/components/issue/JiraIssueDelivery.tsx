import type {
  EnvironmentId,
  JiraDeliverySection,
  JiraTicketWork,
  JiraWorkPullRequest,
} from "@t3tools/contracts";
import { ChevronDownIcon, CircleHelpIcon, ExternalLinkIcon, RocketIcon } from "lucide-react";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";

import { PullRequestMetaRow } from "../pullRequest/PullRequestSummaryTab";
import { PULL_REQUEST_STATE_PRESENTATION, PullRequestGlyph } from "../pullRequest/pullRequestIcons";
import { TicketDeployBadge } from "../threadTickets/ThreadTicketChips";
import { Button } from "../ui/button";
import { Menu, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "../ui/menu";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import {
  DELIVERY_ENVIRONMENTS,
  deliveryBranches,
  deliveryEnvironmentName,
  DeliveryMarkDetail,
  DeliveryMarkGlyph,
  deliveryMarkLabel,
  type DeliveryMark,
} from "./DeliveryEvidence";

/** A ticket's release and pull requests as rows of the issue's own metadata. */
export function JiraIssueDelivery({
  environmentId,
  ticketKey,
  work,
  extraPullRequests,
}: {
  environmentId: EnvironmentId;
  ticketKey: string;
  work: JiraTicketWork;
  extraPullRequests: readonly JiraWorkPullRequest[];
}) {
  const gt = useGT();
  const pullRequests = new Map<string, JiraWorkPullRequest>();
  for (const pr of [...work.pullRequests, ...extraPullRequests])
    pullRequests.set(pr.url, { ...pullRequests.get(pr.url), ...pr });
  return (
    <>
      {work.release !== null || work.deploy ? (
        <PullRequestMetaRow icon={<RocketIcon className="size-3.5" />} label={gt("Release")}>
          <span className="flex min-w-0 flex-wrap items-center gap-2">
            {work.release !== null ? (
              <span className="font-medium tabular-nums">{work.release}</span>
            ) : null}
            {work.deploy ? (
              <TicketDeployBadge
                environmentId={environmentId}
                ticketKey={ticketKey}
                deploy={work.deploy}
              />
            ) : null}
          </span>
        </PullRequestMetaRow>
      ) : null}
      {pullRequests.size > 0 ? (
        <PullRequestMetaRow
          icon={<PullRequestGlyph.pullRequest className="size-3.5" />}
          label={gt("Pull requests")}
        >
          <span className="-ml-2 flex min-w-0 flex-wrap items-center">
            {[...pullRequests.values()].map((pr) => (
              <PullRequestChip key={pr.url} pullRequest={pr} />
            ))}
          </span>
        </PullRequestMetaRow>
      ) : null}
      {work.delivery?.length ? (
        <DeliveryStrip
          project={ticketKey.split("-")[0]!}
          sections={work.delivery}
          assigned={work.release}
        />
      ) : null}
    </>
  );
}

function PullRequestChip({ pullRequest }: { pullRequest: JiraWorkPullRequest }) {
  const gt = useGT();
  const messages = useMessages();
  const presentation = pullRequest.state
    ? PULL_REQUEST_STATE_PRESENTATION[pullRequest.state]
    : null;
  const Icon = presentation?.Icon ?? CircleHelpIcon;
  const name =
    pullRequest.number === undefined ? gt("Pull request") : `#${String(pullRequest.number)}`;
  const description = [
    pullRequest.title,
    presentation ? messages(presentation.label) : gt("State unknown"),
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            size="xs"
            variant="ghost"
            aria-label={`${name} · ${description}`}
            render={<a href={pullRequest.url} target="_blank" rel="noopener noreferrer" />}
          />
        }
      >
        <Icon aria-hidden className={presentation?.toneClassName ?? "text-muted-foreground"} />
        {name}
      </TooltipTrigger>
      <TooltipPopup>{description}</TooltipPopup>
    </Tooltip>
  );
}

/** One release's path from main to production. Other releases swap into the same strip. */
function DeliveryStrip({
  project,
  sections,
  assigned,
}: {
  project: string;
  sections: readonly JiraDeliverySection[];
  assigned: string | null;
}) {
  const gt = useGT();
  const messages = useMessages();
  const [chosen, setChosen] = useState<string | null>(null);
  // Sections run newest first, so the last is the release the ticket started in.
  const section =
    sections.find((candidate) => candidate.release === chosen) ??
    sections.find((candidate) => candidate.release === assigned) ??
    sections.at(-1)!;
  return (
    <div className="flex items-stretch divide-x divide-border/60 overflow-hidden rounded-lg border border-border/60 bg-card/40">
      {sections.length > 1 ? (
        <div className="flex shrink-0 items-center px-0.5">
          <Menu>
            <MenuTrigger
              render={
                <Button
                  size="xs"
                  variant="ghost"
                  aria-label={gt("Release {release}", { release: section.release })}
                />
              }
            >
              <span className="tabular-nums">{section.release}</span>
              <ChevronDownIcon aria-hidden className="size-3" />
            </MenuTrigger>
            <MenuPopup align="start">
              <MenuRadioGroup value={section.release} onValueChange={setChosen}>
                {sections.map(({ release }) => (
                  <MenuRadioItem key={release} value={release}>
                    {gt("Release {release}", { release })}
                  </MenuRadioItem>
                ))}
              </MenuRadioGroup>
            </MenuPopup>
          </Menu>
        </div>
      ) : null}
      <div className="flex min-w-0 flex-[3]">
        {deliveryBranches(project).map(({ key, label }) => (
          <DeliveryStage key={key} name={messages(label)} mark={section[key]} />
        ))}
      </div>
      <div className="flex min-w-0 flex-[5]">
        {DELIVERY_ENVIRONMENTS.map((environment) => (
          <DeliveryStage
            key={environment}
            name={deliveryEnvironmentName(project, environment)}
            mark={section.environments[environment] ?? { state: "unknown" }}
            target={section.target === environment}
          />
        ))}
      </div>
    </div>
  );
}

function DeliveryStage({
  name,
  mark,
  target = false,
}: {
  name: string;
  mark: DeliveryMark;
  target?: boolean;
}) {
  const gt = useGT();
  const messages = useMessages();
  return (
    <Popover>
      <PopoverTrigger
        openOnHover
        aria-label={[name, messages(deliveryMarkLabel(mark)), mark.occupantRelease]
          .filter(Boolean)
          .join(" · ")}
        render={
          <button
            type="button"
            className="flex min-w-0 flex-1 cursor-pointer flex-col items-center gap-0.5 py-1.5 outline-none hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-popup-open:bg-accent/60"
          />
        }
      >
        <span className="max-w-full truncate text-2xs text-muted-foreground">{name}</span>
        <span className="flex items-center gap-0.5">
          <DeliveryMarkGlyph mark={mark} target={target} />
          {mark.occupantRelease ? (
            <span className="text-2xs text-muted-foreground tabular-nums">
              {mark.occupantRelease}
            </span>
          ) : null}
        </span>
      </PopoverTrigger>
      <PopoverPopup padding="compact" width="sm">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <DeliveryMarkDetail mark={mark} />
          </div>
          {mark.url ? (
            <Button
              size="xs"
              variant="ghost"
              render={<a href={mark.url} target="_blank" rel="noopener noreferrer" />}
            >
              {gt("Run")}
              <ExternalLinkIcon aria-hidden className="size-3" />
            </Button>
          ) : null}
        </div>
      </PopoverPopup>
    </Popover>
  );
}
