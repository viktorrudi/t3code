import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as NodeOS from "node:os";
import * as Option from "effect/Option";
import {
  IssueTrackerKind,
  SENSONEO_JIRA_HOST,
  type OrchestrationProjectShell,
} from "@t3tools/contracts";

export const JIRA_TRACKER = IssueTrackerKind.make("jira");
export const JIRA_HOST = SENSONEO_JIRA_HOST;
export const JIRA_PROJECTS = ["RET", "GRE", "DRSI", "FED"] as const;

export const ticketRoot = () =>
  (process.env.TICKET_ROOT || `${NodeOS.homedir()}/Documents/Repositories/sensoneo`).replace(
    /\/+$/u,
    "",
  );

/** The ticket skill's scripts; the Sensoneo Claude home is `~/.claude` here and `~/.claude-sensoneo` on Agents Mac. */
export const ticketScripts = Effect.fn("SensoneoJira.ticketScripts")(function* () {
  const configured = yield* Config.String("T3_JIRA_TICKET_SCRIPTS").pipe(Config.option);
  if (Option.isSome(configured)) return configured.value;
  const fs = yield* FileSystem.FileSystem;
  const homes = [".claude", ".claude-sensoneo"].map(
    (home) => `${NodeOS.homedir()}/${home}/skills/ticket/scripts`,
  );
  for (const dir of homes) {
    if (yield* fs.exists(dir).pipe(Effect.orElseSucceed(() => false))) return dir;
  }
  return homes[0]!;
});

export function jiraScopes(project: Pick<OrchestrationProjectShell, "workspaceRoot">) {
  const root = ticketRoot();
  const workspace = project.workspaceRoot.replace(/\/+$/u, "");
  if (workspace === `${root}/frontend`) return JIRA_PROJECTS;
  if (workspace === `${root}/test-composer/test-composer`) return ["FED"] as const;
  return [];
}

export function jiraProject(key: string) {
  const match = /^(RET|GRE|DRSI|FED)-\d{1,9}$/u.exec(key);
  return JIRA_PROJECTS.find((project) => project === match?.[1]);
}
