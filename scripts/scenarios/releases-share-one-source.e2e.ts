/// <reference lib="dom" />
import type { IssueListEntry, IssueListResult } from "@t3tools/contracts";
import { expect } from "e2e";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { T3_HOME } from "../e2e.config.ts";
import { SECOND_HOME, startSecondServer } from "./second-server.ts";
import { runPromise, test, WEB } from "./t3.ts";

test(
  "Releases use the same authority when the primary machine has different observations",
  WEB,
  async ({ t3, app, browser, screen }) => {
    await t3.project("demo");
    const server = startSecondServer(app.baseUrl ?? "");
    try {
      const { host, token } = await server.ready;
      await runPromise(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const authorityId = (yield* fs.readFileString(
            path.join(SECOND_HOME, "userdata/environment-id"),
          )).trim();
          for (const home of [T3_HOME, SECOND_HOME]) {
            const file = path.join(home, "userdata/settings.json");
            const codec = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown));
            const settings = yield* Schema.decodeEffect(codec)(yield* fs.readFileString(file));
            yield* fs.writeFileString(
              file,
              yield* Schema.encodeEffect(codec)({
                ...settings,
                jiraDeliveryAuthorityEnvironmentId: authorityId,
              }),
            );
          }
        }),
      );
      await browser.addInitScript((authorityHost: string) => {
        const send = WebSocket.prototype.send;
        WebSocket.prototype.send = function (data) {
          const request = typeof data === "string" ? JSON.parse(data) : null;
          if (request?._tag !== "Request" || request.tag !== "issues.list")
            return send.call(this, data);
          const release = new URL(this.url).host === new URL(authorityHost).host ? "48" : "47";
          const entry: IssueListEntry = {
            tracker: "jira" as IssueListEntry["tracker"],
            host: "sensoneosk.atlassian.net",
            scope: "DRSI",
            key: "DRSI-1",
            displayKey: "DRSI-1",
            projectId: "demo" as IssueListEntry["projectId"],
            projectTitle: "demo",
            title: "Shared release ticket",
            url: "https://sensoneosk.atlassian.net/browse/DRSI-1",
            author: null,
            assignees: [],
            labels: [],
            commentCount: 0,
            state: { category: "open", name: "Open" },
            createdAt: "2026-10-01T00:00:00Z",
            updatedAt: "2026-10-01T00:00:00Z",
            closedAt: null,
            jiraWork: {
              registered: true,
              release,
              fixVersions: [],
              linkedChatCount: 0,
              chats: [],
              pullRequests: [],
              delivery: [
                {
                  release,
                  target: "QA",
                  sourceStale: false,
                  activity: [],
                  main: { state: "found" },
                  source: { state: "verified" },
                  mirror: { state: "verified" },
                  environments: { QA: { state: "pending", occupantRelease: release } },
                },
              ],
            },
          };
          const value: IssueListResult = {
            viewers: {},
            trackers: [
              {
                tracker: entry.tracker,
                host: entry.host,
                configured: true,
                capabilities: null,
                projectCount: 1,
                detail: null,
              },
            ],
            entries: [entry],
            errors: [],
            nextCursors: {},
          };
          queueMicrotask(() =>
            this.dispatchEvent(
              new MessageEvent("message", {
                data: JSON.stringify({
                  _tag: "Exit",
                  requestId: request.id,
                  exit: { _tag: "Success", value },
                }),
              }),
            ),
          );
        };
      }, host);
      await t3.open("/settings/connections");
      await screen.getByRole("button", "Add environment").tap();
      const dialog = screen.getByRole("dialog");
      await dialog.getByPlaceholder("backend.example.com").fill(host);
      await dialog.getByPlaceholder("PAIRCODE").fill(token);
      await dialog.getByRole("button", "Add environment").tap();
      await browser.locator('button[aria-label^="More actions for"]').first().waitFor();
      await app.open("/issues");
      await screen.getByText("Shared release ticket", { exact: true }).waitFor();
      await app.screenshot("shared-release-state");
      await expect(browser.locator("[data-release-overview]")).toContainText("Release 48");
      await expect(browser.locator("[data-release-overview]")).not.toContainText("Release 47");
      await app.open("/settings/connections");
      const actions = browser.locator('button[aria-label^="More actions for"]').first();
      await actions.click();
      await screen.getByRole("menuitem", "Remove from this device…").press("Enter");
      await screen.getByRole("button", "Confirm").press("Enter");
      await actions.waitFor({ state: "hidden" });
      await app.open("/issues");
      await expect(
        screen.getByText(
          "The shared release source is unavailable. Reconnect to load release state.",
          { exact: true },
        ),
      ).toBeVisible();
      await expect(browser.locator("[data-release-overview]")).toBeHidden();
      await app.screenshot("shared-release-source-unavailable");
    } finally {
      await server.stop();
    }
  },
);
