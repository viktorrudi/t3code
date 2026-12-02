import type { EnvironmentIssueEntry } from "@t3tools/client-runtime/issue-list";
import type { EnvironmentId, JiraDeliverySection, JiraWorkPullRequest } from "@t3tools/contracts";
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
  CheckIcon,
  CircleCheckIcon,
  GitCommitHorizontalIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CircleHelpIcon,
  MessageSquareIcon,
  SlidersHorizontalIcon,
  XIcon,
} from "lucide-react";
import { Fragment, useState } from "react";
import { T, useGT, useMessages } from "gt-react";
import { useClientSettings } from "~/hooks/useSettings";
import { ToggleGroup, Toggle } from "../ui/toggle-group";
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from "../ui/table";
import { Button } from "../ui/button";
import { Menu, MenuTrigger, MenuPopup, MenuItem, MenuRadioGroup, MenuRadioItem } from "../ui/menu";
import { PullRequestActorAvatar } from "../pullRequest/pullRequestPresentation";
import { PULL_REQUEST_STATE_PRESENTATION } from "../pullRequest/pullRequestIcons";
import { RefreshIcon } from "../ui/refresh-icon";
import type { IssueRowTarget } from "./IssueRow";

type Mark = JiraDeliverySection["main"];
function EvidenceMark({ mark, target = false }: { mark: Mark; target?: boolean }) {
  const gt = useGT();
  const label =
    mark.state === "found"
      ? gt("Commits found on main")
      : mark.state === "verified-later"
        ? gt("Verified through a later release")
        : mark.state === "release-only"
          ? gt("Changes found only on the release")
          : mark.state === "pending"
            ? gt("No commits matched to this ticket")
            : mark.state === "deploying"
              ? gt("Deploying")
              : mark.state === "partial"
                ? gt("Partial coverage")
                : mark.state === "verified"
                  ? gt("Verified")
                  : mark.state === "missing"
                    ? gt("Missing commits")
                    : mark.state === "other"
                      ? gt("Another release is running here")
                      : mark.state === "stale"
                        ? gt("Last observed evidence; current coverage is not verified")
                        : gt("Coverage unknown");
  const Icon =
    mark.state === "verified"
      ? CircleCheckIcon
      : mark.state === "found"
        ? GitCommitHorizontalIcon
        : mark.state === "verified-later"
          ? CheckIcon
          : mark.state === "missing"
            ? XIcon
            : mark.state === "deploying"
              ? ArrowUpIcon
              : CircleHelpIcon;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            role="img"
            aria-label={label}

            className={`inline-flex size-6 items-center justify-center rounded ${target ? "border border-border" : ""} ${mark.state === "verified" ? "bg-success/15 text-success-foreground" : mark.state === "missing" ? "text-destructive" : "text-muted-foreground"}`}
          >
            {mark.state === "other" || mark.state === "pending" ? (
              "·"
            ) : mark.state === "partial" ? (
              `${mark.covered}/${mark.expected}`
            ) : (
              <Icon
                aria-hidden
                className={mark.state === "verified" ? "size-4 stroke-3" : "size-3.5"}
              />
            )}
          </span>
        }
      />{" "}
      <TooltipPopup>
        {[
          label,
          mark.occupantRelease,
          mark.revision?.slice(0, 10),
          mark.observedAt,
          gt("Matches the last fetched main; branch tips may be out of date"),
        ]
          .filter(Boolean)
          .join(" · ")}
      </TooltipPopup>
    </Tooltip>
  );
}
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
export function ReleaseOverview({
  entries,
  onSelect,
  refreshing,
  onRefresh,
}: {
  refreshing: boolean;
  onRefresh: () => void;
  entries: readonly EnvironmentIssueEntry[];
  onSelect: (entry: IssueRowTarget) => void;
}) {
  const gt = useGT();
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
  const envs = project === "DRSI" ? ["DEVL", "TEST", "STAG", "PROD"] : ["DEV", "QA", "UAT", "PROD"];
  const envKeys = ["DEV", "QA", "UAT", "PROD"];
  const columns = project === "RET" ? ["Main", "Release", "Mirror"] : ["Main", "Mirror"];
  const row = (entry: EnvironmentIssueEntry, section?: JiraDeliverySection) => {
    const chats = visibleLinkedThreads(
      entry.jiraWork?.chats ?? [],
      entry.environmentId,
      loadedThreadRefs,
      hiddenKeys,
      hidingAnywhere,
    );
    return (
      <div
        data-release-row
        key={`${entry.environmentId}:${entry.key}:${section?.release}`}
        className="flex min-h-10 items-center gap-1 border-b border-border/40 py-1 hover:bg-accent/40"
      >
        <div className="flex w-8 shrink-0 justify-center">
          <PullRequests prs={entry.jiraWork?.pullRequests ?? []} entry={entry} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-1">
            {entry.assignees.map((assignee) => (
              <Tooltip key={assignee.login}>
                <TooltipTrigger
                  render={
                    <span
                      role="img"
                      aria-label={assignee.name ?? assignee.login}
                      className="shrink-0"
                    />
                  }
                >
                  <PullRequestActorAvatar actor={assignee} />
                </TooltipTrigger>
                <TooltipPopup>{assignee.name ?? assignee.login}</TooltipPopup>
              </Tooltip>
            ))}
            <button
              type="button"
              className="min-w-0 flex-1 truncate text-left text-xs focus-visible:outline focus-visible:outline-ring"
              onClick={() => onSelect(entry)}
            >
              <span className="mr-2 font-mono text-muted-foreground">{entry.displayKey}</span>
              {entry.title}
            </button>
            {chats.length === 1 ? (
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={gt("Open linked chat")}
                render={
                  <Link
                    to="/$environmentId/$threadId"
                    params={{ environmentId: entry.environmentId, threadId: chats[0]!.id }}
                  />
                }
              >
                <MessageSquareIcon aria-hidden className="size-3.5" />
              </Button>
            ) : chats.length > 1 ? (
              <Menu>
                <MenuTrigger
                  render={<Button size="xs" variant="ghost" aria-label={gt("Linked chats")} />}
                >
                  <MessageSquareIcon aria-hidden className="size-3.5" />
                  {chats.length}
                </MenuTrigger>
                <MenuPopup>
                  {chats.map((chat) => (
                    <MenuItem
                      key={chat.id}
                      render={
                        <Link
                          to="/$environmentId/$threadId"
                          params={{ environmentId: entry.environmentId, threadId: chat.id }}
                        />
                      }
                    >
                      {chat.title}
                    </MenuItem>
                  ))}
                </MenuPopup>
              </Menu>
            ) : null}
          </div>
          {section ? (
            <div className="flex items-center gap-2 text-xs text-muted-foreground @min-[640px]/issue-list:hidden">
              {columns.map((col) => (
                <Fragment key={col}>
                  <span>
                    {col === "Main" ? gt("Main") : col === "Release" ? gt("Release") : gt("Mirror")}
                  </span>
                  <EvidenceMark
                    mark={
                      col === "Main"
                        ? section.main
                        : col === "Release"
                          ? section.source
                          : section.mirror
                    }
                  />
                </Fragment>
              ))}
              {section.target !== "none" && section.target !== "unset" ? (
                <>
                  <span>{envs[envKeys.indexOf(section.target)]}</span>
                  <EvidenceMark
                    mark={section.environments[section.target] ?? { state: "unknown" }}
                    target
                  />
                  {section.activity.some(
                    (activity) => activity.env === section.target && activity.covered,
                  ) ? (
                    <ArrowUpIcon
                      role="img"
                      aria-label={gt("Deploying")}
                      className="size-3 text-info-foreground"
                    />
                  ) : null}
                </>
              ) : null}
              {Object.entries(section.environments)
                .filter(
                  ([env, mark]) =>
                    env !== section.target &&
                    (mark.state === "missing" || mark.state === "partial"),
                )
                .map(([env, mark]) => (
                  <Fragment key={env}>
                    <span>{envs[envKeys.indexOf(env)]}</span>
                    <EvidenceMark mark={mark} />
                  </Fragment>
                ))}
            </div>
          ) : null}
        </div>
        {section ? (
          <div className="hidden items-center @min-[640px]/issue-list:flex">
            {columns.map((col) => (
              <div key={col} className="flex w-11 justify-center">
                <EvidenceMark
                  mark={
                    col === "Main"
                      ? section.main
                      : col === "Release"
                        ? section.source
                        : section.mirror
                  }
                />
              </div>
            ))}
            {envKeys.map((env) => (
              <div key={env} className="flex w-12 justify-center">
                <EvidenceMark
                  mark={section.environments[env] ?? { state: "unknown" }}
                  target={section.target === env}
                />
                {section.activity.some((activity) => activity.env === env && activity.covered) ? (
                  <ArrowUpIcon
                    role="img"
                    aria-label={gt("Deploying")}
                    className="size-3 text-info-foreground"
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
    <div data-release-overview className="flex flex-col gap-5">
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
        <div className="overflow-hidden rounded-lg border border-border/70 bg-card/40">
          <Table aria-label={gt("Running now")}>
            <TableHeader>
              <TableRow>
                {envs.map((env) => (
                  <TableHead key={env}>{env}</TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              <TableRow>
                {envKeys.map((env) => {
                  const mark = tickets
                    .flatMap((entry) => entry.jiraWork?.delivery ?? [])
                    .map((section) => section.environments[env])
                    .find((mark) => mark?.occupantRelease);
                  return (
                    <TableCell key={env}>
                      <span className="font-mono text-sm font-medium">
                        {mark?.occupantRelease ?? "?"}
                      </span>
                    </TableCell>
                  );
                })}
              </TableRow>
            </TableBody>
          </Table>
        </div>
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
      {sections.map((release) => {
        const rows = tickets
          .flatMap((entry) => {
            const section = entry.jiraWork?.delivery?.find((r) => r.release === release);
            return section ? [{ entry, section }] : [];
          })
          .sort((a, b) => {
            const rank = (section: JiraDeliverySection) =>
              section.target === "none" || section.target === "unset"
                ? 2
                : ["verified", "verified-later"].includes(
                      section.environments[section.target]?.state ?? "",
                    )
                  ? 1
                  : 0;
            return (
              rank(a.section) - rank(b.section) ||
              a.entry.key.localeCompare(b.entry.key, undefined, { numeric: true })
            );
          })
          .filter(
            ({ section }) =>
              filter === "all" ||
              (filter === "unverified"
                ? section.target !== "none" &&
                  section.target !== "unset" &&
                  !["verified", "verified-later"].includes(
                    section.environments[section.target]?.state ?? "",
                  )
                : [section.source, section.mirror, ...Object.values(section.environments)].some(
                    (mark) => mark.state === "missing" || mark.state === "partial",
                  )),
          );
        if (!rows.length) return null;
        const sectionId = `${project}:section:${release}`;
        const canFold =
          sections.indexOf(release) >= 2 &&
          filter === "all" &&
          !rows.some(
            ({ section }) =>
              section.activity.length > 0 ||
              Object.values(section.environments).some((mark) => mark.occupantRelease === release),
          );
        const collapsed = sectionOverrides.get(sectionId) ?? canFold;
        return (
          <section key={release}>
            <div className="mb-1 flex items-center gap-2 px-2">
              <h2 className="text-sm font-medium">
                <Button
                  size="sm"
                  variant="ghost"
                  aria-expanded={!collapsed}
                  onClick={() =>
                    setSectionOverrides((old) => new Map(old).set(sectionId, !collapsed))
                  }
                >
                  {collapsed ? (
                    <ChevronRightIcon aria-hidden className="size-3.5" />
                  ) : (
                    <ChevronDownIcon aria-hidden className="size-3.5" />
                  )}
                  {gt("Release {release}", { release })}
                </Button>
              </h2>
              {rows[0]?.section.activity?.map((activity) => (
                <Button
                  key={`${activity.state}:${activity.env}:${activity.url ?? ""}`}
                  size="xs"
                  variant="ghost-muted"
                  aria-label={
                    activity.state === "approval" ? gt("Awaiting approval") : gt("Deploying")
                  }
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
                  {envs[envKeys.indexOf(activity.env)] ?? activity.env}
                </Button>
              ))}
            </div>
            {!collapsed ? (
              <>
                <div className="hidden h-8 items-center text-2xs text-muted-foreground @min-[640px]/issue-list:flex">
                  <span className="w-8 text-center">PR</span>
                  <span className="flex-1" />
                  {columns.map((c) => (
                    <span className="w-11 text-center" key={c}>
                      {c === "Main" ? gt("Main") : c === "Release" ? gt("Release") : gt("Mirror")}
                    </span>
                  ))}
                  {envs.map((env) => (
                    <span key={env} className="w-12 text-center">
                      {env}
                    </span>
                  ))}
                </div>
                {rows
                  .filter(
                    ({ entry, section }) =>
                      filter !== "all" ||
                      expanded.has(`${project}:${release}`) ||
                      !["verified", "verified-later"].includes(
                        section.environments[section.target]?.state ?? "",
                      ) ||
                      entry.jiraWork?.pullRequests.some(
                        (pr) => pr.state === "open" || pr.state === "draft",
                      ),
                  )
                  .map(({ entry, section }) => row(entry, section))}
                {filter === "all" &&
                rows.some(({ section }) =>
                  ["verified", "verified-later"].includes(
                    section.environments[section.target]?.state ?? "",
                  ),
                ) ? (
                  <div className="flex justify-center pt-2 pb-1">
                    <Button
                      variant="ghost-muted"
                      size="xs"
                      aria-label={gt("Show verified tickets")}
                      aria-expanded={expanded.has(`${project}:${release}`)}
                      onClick={() => toggle(`${project}:${release}`)}
                    >
                      {expanded.has(`${project}:${release}`) ? (
                        <ChevronDownIcon aria-hidden className="size-3.5" />
                      ) : (
                        <ChevronRightIcon aria-hidden className="size-3.5" />
                      )}{" "}
                      <CircleCheckIcon aria-hidden className="size-3 text-success-foreground" />{" "}
                      {
                        rows.filter(({ section }) =>
                          ["verified", "verified-later"].includes(
                            section.environments[section.target]?.state ?? "",
                          ),
                        ).length
                      }
                    </Button>
                  </div>
                ) : null}
              </>
            ) : null}
          </section>
        );
      })}
      {tickets.some((entry) => !entry.jiraWork?.release) ? (
        <section>
          <Button
            variant="ghost-muted"
            size="sm"
            onClick={() => toggle(`${project}:unassigned`)}
            aria-expanded={expanded.has(`${project}:unassigned`)}
          >
            {expanded.has(`${project}:unassigned`) ? (
              <ChevronDownIcon aria-hidden className="size-3.5" />
            ) : (
              <ChevronRightIcon aria-hidden className="size-3.5" />
            )}{" "}
            <T>Unassigned</T> {tickets.filter((entry) => !entry.jiraWork?.release).length}
          </Button>
          {expanded.has(`${project}:unassigned`)
            ? tickets.filter((entry) => !entry.jiraWork?.release).map((entry) => row(entry))
            : null}
        </section>
      ) : null}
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
