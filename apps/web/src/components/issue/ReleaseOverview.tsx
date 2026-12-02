import type { EnvironmentIssueEntry } from "@t3tools/client-runtime/issue-list";
import { issueEntryKey } from "@t3tools/client-runtime/state/issues";
import type {
  EnvironmentId,
  JiraDeliverySection,
  JiraWorkPullRequest,
  ThreadId,
} from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { visibleLinkedThreads } from "@t3tools/client-runtime/state/threads";
import { useAnyEnvironmentHiding, useEnvironmentThreadRefs } from "~/state/entities";
import { environmentThreadShells } from "~/state/threads";
import { useEnvironments, usePrimaryEnvironmentId } from "~/state/environments";
import { pullRequestLinkPanelTarget } from "~/lib/openPullRequestLink";
import { ISSUES_PANEL_REF, useRightPanelStore } from "~/rightPanelStore";
import { Tooltip, TooltipTrigger, TooltipPopup } from "../ui/tooltip";
import { Link } from "@tanstack/react-router";
import {
  ArrowUpIcon,
  HourglassIcon,
  CircleCheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CircleHelpIcon,
  MessageSquareIcon,
  SlidersHorizontalIcon,
} from "lucide-react";
import { useState } from "react";
import { T, useGT, useMessages } from "gt-react";
import { useClientSettings } from "~/hooks/useSettings";
import { ToggleGroup, Toggle } from "../ui/toggle-group";
import { Button, InlineButton } from "../ui/button";
import { Menu, MenuTrigger, MenuPopup, MenuItem, MenuRadioGroup, MenuRadioItem } from "../ui/menu";
import { PullRequestActorAvatar } from "../pullRequest/pullRequestPresentation";
import { PULL_REQUEST_STATE_PRESENTATION } from "../pullRequest/pullRequestIcons";
import { RefreshIcon } from "../ui/refresh-icon";
import { cn } from "~/lib/utils";
import {
  DELIVERY_ENVIRONMENTS,
  deliveryBranches,
  deliveryEnvironmentName,
  DeliveryMarkTooltip,
} from "./DeliveryEvidence";
import type { IssueRowTarget } from "./IssueRow";

const targetVerified = (section: JiraDeliverySection) =>
  ["verified", "verified-later"].includes(section.environments[section.target]?.state ?? "");
const hasTarget = (section: JiraDeliverySection) =>
  section.target !== "none" && section.target !== "unset";

const FRAME_CLASS = "rounded-lg border border-border/60 bg-card/40";
const BAND_CLASS = "flex min-h-8 flex-wrap items-center rounded-md bg-muted/40";
// Narrow lists give the title its own line, so every release keeps the same evidence columns.
const ROW_CLASS =
  "relative grid grid-cols-[2rem_minmax(0,1fr)_auto] items-center border-b border-border/40 py-1 last:border-b-0 @min-[640px]/issue-list:min-h-9 @min-[640px]/issue-list:grid-cols-[2rem_6.5rem_minmax(0,1fr)_auto]";
const BRANCH_CELL_CLASS =
  "flex w-8 justify-center @min-[480px]/issue-list:w-9 @min-[640px]/issue-list:w-12";
const ENVIRONMENT_CELL_CLASS =
  "relative flex w-7 justify-center nth-last-4:ml-1 @min-[480px]/issue-list:w-8 @min-[640px]/issue-list:w-12";

function PullRequests({
  prs,
  entry,
}: {
  prs: readonly JiraWorkPullRequest[];
  entry: EnvironmentIssueEntry;
}) {
  const gt = useGT();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const openInApp = useClientSettings((settings) => settings.pullRequestLinksOpenInApp);
  const resolve = useMessages();
  const open = (event: React.MouseEvent, url: string) => {
    if (!openInApp || event.metaKey || event.ctrlKey) return;
    const target = pullRequestLinkPanelTarget({
      url,
      environmentId: entry.environmentId,
      primaryEnvironmentId,
      lendHostProject: false,
    });
    if (!target) return;
    event.preventDefault();
    useRightPanelStore.getState().openPullRequest(ISSUES_PANEL_REF, {
      projectId: target.project.id,
      environmentId: target.project.environmentId,
      repository: target.repository,
      number: target.number,
      ...(target.host ? { host: target.host } : {}),
    });
  };
  const chosen = prs.find((pr) => pr.state === "open" || pr.state === "draft") ?? prs[0];
  if (!chosen) return <span className="text-muted-foreground">·</span>;
  const Icon = chosen.state ? PULL_REQUEST_STATE_PRESENTATION[chosen.state].Icon : CircleHelpIcon;
  const label = prs
    .map(
      (pr) =>
        `${gt("Pull request")} ${pr.number ?? ""}: ${pr.state ? resolve(PULL_REQUEST_STATE_PRESENTATION[pr.state].label) : gt("State unknown")}${pr.observedAt ? ` · ${pr.observedAt}` : ""}`,
    )
    .join("; ");
  if (prs.length === 1)
    return (
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label={label}
        render={
          <a
            href={chosen.url}
            onClick={(event) => open(event, chosen.url)}
            target="_blank"
            rel="noopener noreferrer"
          />
        }
      >
        <Icon
          aria-hidden
          className={`size-3.5 ${chosen.state ? PULL_REQUEST_STATE_PRESENTATION[chosen.state].toneClassName : "text-muted-foreground"}`}
        />
      </Button>
    );
  return (
    <Menu>
      <MenuTrigger render={<Button size="xs" variant="ghost" aria-label={label} />}>
        <Icon aria-hidden className="size-3.5" />
        {prs.length}
      </MenuTrigger>
      <MenuPopup>
        {prs.map((pr) => (
          <MenuItem
            key={pr.url}
            render={
              <a
                href={pr.url}
                onClick={(event) => open(event, pr.url)}
                target="_blank"
                rel="noopener noreferrer"
              />
            }
          >
            #{pr.number} {pr.title} ·{" "}
            {pr.state
              ? resolve(PULL_REQUEST_STATE_PRESENTATION[pr.state].label)
              : gt("State unknown")}
          </MenuItem>
        ))}
      </MenuPopup>
    </Menu>
  );
}
function LinkedChats({
  chats,
  environmentId,
}: {
  chats: ReadonlyArray<{ readonly id: ThreadId; readonly title: string }>;
  environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const only = chats[0];
  if (!only) return null;
  if (chats.length === 1)
    return (
      <Button
        size="icon-xs"
        variant="ghost"
        aria-label={gt("Open linked chat")}
        render={
          <Link to="/$environmentId/$threadId" params={{ environmentId, threadId: only.id }} />
        }
      >
        <MessageSquareIcon aria-hidden className="size-3.5" />
      </Button>
    );
  return (
    <Menu>
      <MenuTrigger render={<Button size="xs" variant="ghost" aria-label={gt("Linked chats")} />}>
        <MessageSquareIcon aria-hidden className="size-3.5" />
        {chats.length}
      </MenuTrigger>
      <MenuPopup>
        {chats.map((chat) => (
          <MenuItem
            key={chat.id}
            render={
              <Link to="/$environmentId/$threadId" params={{ environmentId, threadId: chat.id }} />
            }
          >
            {chat.title}
          </MenuItem>
        ))}
      </MenuPopup>
    </Menu>
  );
}

function DisclosureIcon({ open }: { open: boolean }) {
  const Icon = open ? ChevronDownIcon : ChevronRightIcon;
  return <Icon aria-hidden className="size-3.5" />;
}

export function ReleaseOverview({
  entries,
  selected,
  onSelect,
  refreshing,
  onRefresh,
}: {
  refreshing: boolean;
  onRefresh: () => void;
  entries: readonly EnvironmentIssueEntry[];
  /** The ticket open in the detail panel. */
  selected: EnvironmentIssueEntry | null;
  onSelect: (entry: IssueRowTarget) => void;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const [project, setProjectValue] = useState(() => {
    try {
      const v = localStorage.getItem("t3.issues.release-project");
      return v === "RET" || v === "GRE" ? v : "DRSI";
    } catch {
      return "DRSI";
    }
  });
  const setProject = (value: string) => {
    setProjectValue(value);
    try {
      localStorage.setItem("t3.issues.release-project", value);
    } catch {
      /* Storage can be unavailable. */
    }
  };
  const [filter, setFilterValue] = useState(() => {
    try {
      const v = localStorage.getItem("t3.issues.release-filter");
      return v === "unverified" || v === "missing" ? v : "all";
    } catch {
      return "all";
    }
  });
  const setFilter = (value: string) => {
    setFilterValue(value);
    try {
      localStorage.setItem("t3.issues.release-filter", value);
    } catch {
      /* Storage can be unavailable. */
    }
  };
  const [sectionOverrides, setSectionOverrides] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const { environments: sources } = useEnvironments();
  const [selectedSource, setSelectedSource] = useState<EnvironmentId | null>(null);
  const environment = selectedSource ?? primaryEnvironmentId;
  const answeredSources = [
    ...new Set(
      entries.filter((entry) => entry.tracker === "jira").map((entry) => entry.environmentId),
    ),
  ];
  const hiddenKeys = useAtomValue(environmentThreadShells.hiddenThreadKeysAtom);
  const hidingAnywhere = useAnyEnvironmentHiding();
  const loadedThreadRefs = useEnvironmentThreadRefs(environment ?? null);
  const tickets = entries.filter(
    (entry) =>
      entry.environmentId === environment &&
      entry.tracker === "jira" &&
      entry.scope === project &&
      entry.jiraWork?.registered,
  );
  const sections = [
    ...new Set(
      tickets.flatMap((entry) => entry.jiraWork?.delivery?.map((row) => row.release) ?? []),
    ),
  ].sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  const toggle = (id: string) =>
    setExpanded((old) => {
      const next = new Set(old);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const branches = deliveryBranches(project);
  const unassigned = tickets.filter((entry) => !entry.jiraWork?.release);
  const unassignedId = `${project}:unassigned`;
  const row = (entry: EnvironmentIssueEntry, section?: JiraDeliverySection) => {
    const chats = visibleLinkedThreads(
      entry.jiraWork?.chats ?? [],
      entry.environmentId,
      loadedThreadRefs,
      hiddenKeys,
      hidingAnywhere,
    );
    const current =
      selected?.environmentId === entry.environmentId &&
      issueEntryKey(selected) === issueEntryKey(entry);
    return (
      <div
        role="row"
        data-release-row
        key={`${entry.environmentId}:${entry.key}:${section?.release}`}
        className={cn(ROW_CLASS, current ? "bg-accent" : "hover:bg-accent/40")}
      >
        <div
          role="cell"
          className="relative z-10 row-span-2 flex justify-center @min-[640px]/issue-list:row-span-1"
        >
          <PullRequests prs={entry.jiraWork?.pullRequests ?? []} entry={entry} />
        </div>
        <div
          role="cell"
          className="flex min-w-0 items-center gap-1 @min-[640px]/issue-list:gap-1.5"
        >
          {entry.assignees.map((assignee) => (
            <Tooltip key={assignee.login}>
              <TooltipTrigger
                render={
                  <span
                    role="img"
                    aria-label={assignee.name ?? assignee.login}
                    className="relative z-10 shrink-0"
                  />
                }
              >
                <PullRequestActorAvatar actor={assignee} />
              </TooltipTrigger>
              <TooltipPopup>{assignee.name ?? assignee.login}</TooltipPopup>
            </Tooltip>
          ))}
          {entry.assignees.length === 0 ? <span className="size-4 shrink-0" /> : null}
          <button
            type="button"
            aria-label={`${entry.displayKey} ${entry.title}`}
            aria-current={current ? "true" : undefined}
            className="min-w-0 cursor-pointer text-left outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring"
            onClick={() => onSelect(entry)}
          >
            <span className="block truncate font-mono text-xs text-muted-foreground">
              {entry.displayKey}
            </span>
          </button>
        </div>
        <div
          role="cell"
          className="col-span-2 col-start-2 row-start-2 flex min-w-0 items-center gap-1 @min-[640px]/issue-list:col-span-1 @min-[640px]/issue-list:col-start-3 @min-[640px]/issue-list:row-start-1 @min-[640px]/issue-list:pr-3"
        >
          <span className="min-w-0 truncate text-xs">{entry.title}</span>
          <span className="relative z-10 -my-1 flex shrink-0">
            <LinkedChats chats={chats} environmentId={entry.environmentId} />
          </span>
        </div>
        {section ? (
          <div className="relative z-10 col-start-3 row-start-1 flex items-center @min-[640px]/issue-list:col-start-4">
            {branches.map(({ key }) => (
              <div role="cell" key={key} className={BRANCH_CELL_CLASS}>
                <DeliveryMarkTooltip mark={section[key]} />
              </div>
            ))}
            {DELIVERY_ENVIRONMENTS.map((env) => (
              <div role="cell" key={env} className={ENVIRONMENT_CELL_CLASS}>
                <DeliveryMarkTooltip
                  mark={section.environments[env] ?? { state: "unknown" }}
                  target={section.target === env}
                />
                {section.activity.some((activity) => activity.env === env && activity.covered) ? (
                  <ArrowUpIcon
                    role="img"
                    aria-label={gt("Deploying")}
                    className="absolute -top-0.5 right-0 size-3 text-info-foreground @min-[640px]/issue-list:right-1.5"
                  />
                ) : null}
              </div>
            ))}
          </div>
        ) : null}
      </div>
    );
  };
  return (
    <div data-release-overview className="flex flex-col gap-4">
      <div className="flex items-center gap-1">
        <ToggleGroup
          value={[project]}
          onValueChange={(values) => {
            if (values[0]) setProject(values[0]);
          }}
          aria-label={gt("Project")}
        >
          {["RET", "DRSI", "GRE"].map((id) => (
            <Toggle key={id} value={id}>
              {id}
            </Toggle>
          ))}
        </ToggleGroup>
        <div className="flex-1" />
        <Menu>
          <MenuTrigger
            render={<Button size="icon-sm" variant="ghost" aria-label={gt("Filter releases")} />}
          >
            <SlidersHorizontalIcon aria-hidden className="size-4" />
          </MenuTrigger>
          <MenuPopup>
            <MenuRadioGroup value={filter} onValueChange={setFilter}>
              <MenuRadioItem value="all">
                <T>All tickets</T>
              </MenuRadioItem>
              <MenuRadioItem value="unverified">
                <T>Target not verified</T>
              </MenuRadioItem>
              <MenuRadioItem value="missing">
                <T>Confirmed release gaps</T>
              </MenuRadioItem>
            </MenuRadioGroup>
          </MenuPopup>
        </Menu>

        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={gt("Refresh issues")}
          onClick={onRefresh}
          disabled={refreshing}
        >
          <RefreshIcon size="md" refreshing={refreshing} />
        </Button>
      </div>
      {project !== "GRE" ? (
        <dl
          aria-label={gt("Running now")}
          className={cn(FRAME_CLASS, "grid grid-cols-4 divide-x divide-border/60")}
        >
          {DELIVERY_ENVIRONMENTS.map((env) => {
            const occupant = tickets
              .flatMap((entry) => entry.jiraWork?.delivery ?? [])
              .map((section) => section.environments[env])
              .find((mark) => mark?.occupantRelease);
            return (
              <div key={env} className="flex h-9 min-w-0 items-center justify-center gap-2 text-xs">
                <dt className="text-muted-foreground">{deliveryEnvironmentName(project, env)}</dt>
                <dd className="font-medium tabular-nums">
                  {occupant?.url ? (
                    <InlineButton
                      render={<a href={occupant.url} target="_blank" rel="noopener noreferrer" />}
                    >
                      {occupant.occupantRelease}
                    </InlineButton>
                  ) : (
                    (occupant?.occupantRelease ?? <span className="text-muted-foreground">?</span>)
                  )}
                </dd>
              </div>
            );
          })}
        </dl>
      ) : null}
      {tickets.some((entry) => entry.jiraWork?.delivery?.some((section) => section.sourceStale)) ? (
        <p
          role="status"
          className="rounded-md bg-warning-surface px-3 py-2 text-xs text-warning-foreground"
        >
          <T>Deployment evidence is out of date. Last observations remain available.</T>
        </p>
      ) : null}
      {answeredSources.length > 1 ? (
        <Menu>
          <MenuTrigger render={<Button size="xs" variant="ghost-muted" />}>
            {sources.find((source) => source.environmentId === environment)?.label}
          </MenuTrigger>
          <MenuPopup>
            {answeredSources.map((id) => (
              <MenuItem key={id} onClick={() => setSelectedSource(id)}>
                {sources.find((source) => source.environmentId === id)?.label ?? id}
              </MenuItem>
            ))}
          </MenuPopup>
        </Menu>
      ) : null}
      <div className="flex flex-col gap-2">
        {sections.map((release) => {
          const rows = tickets
            .flatMap((entry) => {
              const section = entry.jiraWork?.delivery?.find((r) => r.release === release);
              return section ? [{ entry, section }] : [];
            })
            .sort((a, b) => {
              const rank = (section: JiraDeliverySection) =>
                !hasTarget(section) ? 2 : targetVerified(section) ? 1 : 0;
              return (
                rank(a.section) - rank(b.section) ||
                a.entry.key.localeCompare(b.entry.key, undefined, { numeric: true })
              );
            })
            .filter(
              ({ section }) =>
                filter === "all" ||
                (filter === "unverified"
                  ? hasTarget(section) && !targetVerified(section)
                  : [section.source, section.mirror, ...Object.values(section.environments)].some(
                      (mark) => mark.state === "missing" || mark.state === "partial",
                    )),
            );
          if (!rows.length) return null;
          const sectionId = `${project}:section:${release}`;
          const verifiedId = `${project}:${release}`;
          const verifiedCount = rows.filter(({ section }) => targetVerified(section)).length;
          const canFold =
            sections.indexOf(release) >= 2 &&
            filter === "all" &&
            !rows.some(
              ({ section }) =>
                section.activity.length > 0 ||
                Object.values(section.environments).some(
                  (mark) => mark.occupantRelease === release,
                ),
            );
          const collapsed = sectionOverrides.get(sectionId) ?? canFold;
          const shown = collapsed
            ? []
            : rows.filter(
                ({ entry, section }) =>
                  filter !== "all" ||
                  expanded.has(verifiedId) ||
                  !targetVerified(section) ||
                  entry.jiraWork?.pullRequests.some(
                    (pr) => pr.state === "open" || pr.state === "draft",
                  ),
              );
          return (
            <section key={release} className={collapsed ? undefined : "mb-3"}>
              <div role="table" aria-label={gt("Release {release}", { release })}>
                <div role="row" className={BAND_CLASS}>
                  <div
                    role="columnheader"
                    aria-colspan={3}
                    className="flex grow items-center gap-1"
                  >
                    <h2>
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-expanded={!collapsed}
                        onClick={() =>
                          setSectionOverrides((old) => new Map(old).set(sectionId, !collapsed))
                        }
                      >
                        <DisclosureIcon open={!collapsed} />
                        {gt("Release {release}", { release })}
                      </Button>
                    </h2>
                    {rows[0]?.section.activity.map((activity) => {
                      const env = deliveryEnvironmentName(project, activity.env);
                      return (
                        <Button
                          key={`${activity.state}:${activity.env}:${activity.url ?? ""}`}
                          size="xs"
                          variant="ghost-muted"
                          aria-label={[
                            activity.state === "approval"
                              ? gt("Awaiting approval")
                              : gt("Deploying"),
                            env,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                          render={
                            activity.url ? (
                              <a href={activity.url} target="_blank" rel="noopener noreferrer" />
                            ) : undefined
                          }
                        >
                          {activity.state === "approval" ? (
                            <HourglassIcon aria-hidden className="size-3" />
                          ) : (
                            <ArrowUpIcon aria-hidden className="size-3" />
                          )}
                          {env}
                        </Button>
                      );
                    })}
                  </div>
                  {collapsed ? null : (
                    <div className="ml-auto flex h-6 shrink-0 items-center text-3xs text-muted-foreground @min-[640px]/issue-list:text-2xs">
                      {branches.map(({ key, label }) => (
                        <span role="columnheader" className={BRANCH_CELL_CLASS} key={key}>
                          <span className="truncate">{resolve(label)}</span>
                        </span>
                      ))}
                      {DELIVERY_ENVIRONMENTS.map((env) => (
                        <span role="columnheader" key={env} className={ENVIRONMENT_CELL_CLASS}>
                          {deliveryEnvironmentName(project, env)}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
                {shown.map(({ entry, section }) => row(entry, section))}
              </div>
              {!collapsed && filter === "all" && verifiedCount > 0 ? (
                <div className="flex justify-center pt-2">
                  <Button
                    variant="ghost-muted"
                    size="xs"
                    aria-label={gt("Show verified tickets")}
                    aria-expanded={expanded.has(verifiedId)}
                    onClick={() => toggle(verifiedId)}
                  >
                    <DisclosureIcon open={expanded.has(verifiedId)} />
                    <CircleCheckIcon aria-hidden className="size-3 text-success-foreground" />
                    {verifiedCount}
                  </Button>
                </div>
              ) : null}
            </section>
          );
        })}
        {unassigned.length > 0 ? (
          <section>
            <h2 id="releases-unassigned" className={BAND_CLASS}>
              <Button
                variant="ghost-muted"
                size="sm"
                onClick={() => toggle(unassignedId)}
                aria-expanded={expanded.has(unassignedId)}
              >
                <DisclosureIcon open={expanded.has(unassignedId)} />
                <T>Unassigned</T>
                <span className="tabular-nums">{unassigned.length}</span>
              </Button>
            </h2>
            {expanded.has(unassignedId) ? (
              <div role="table" aria-labelledby="releases-unassigned">
                {unassigned.map((entry) => row(entry))}
              </div>
            ) : null}
          </section>
        ) : null}
      </div>
      {tickets.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          <T>No registered tickets loaded.</T>
        </p>
      ) : null}
      {project === "GRE" ? (
        <p className="text-xs text-muted-foreground">
          <T>Deployment evidence is not connected.</T>
        </p>
      ) : null}
    </div>
  );
}
