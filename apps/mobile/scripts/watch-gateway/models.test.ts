import { describe, expect, it } from "vite-plus/test";
import * as DateTime from "effect/DateTime";
import { lastUsed, launchModel, replyModel } from "./models.ts";
import { nestChildren } from "./projection.ts";

const option = (instanceId: string, model: string) => ({
  id: `mac:${instanceId}:${model}`,
  environmentId: "mac",
  instanceId,
  model,
  name: model,
  provider: instanceId,
  driver: instanceId,
  label: model,
  favorite: false,
});

describe("Watch new-chat model", () => {
  const models = [option("claude", "opus"), option("codex-work", "sol")];
  it.each([
    [
      "keeps an available default with its options",
      { instanceId: "claude", model: "opus", options: [1] },
      { instanceId: "claude", model: "opus", options: [1] },
    ],
    [
      "moves a disabled provider's default to the same model elsewhere",
      { instanceId: "codex", model: "sol", options: [1] },
      { instanceId: "codex-work", model: "sol", options: [1] },
    ],
    [
      "falls back to the first model when the default is unavailable",
      { instanceId: "gone", model: "gone" },
      { instanceId: "claude", model: "opus" },
    ],
    ["uses the first model without a default", null, { instanceId: "claude", model: "opus" }],
  ])("%s", (_, selection, expected) => {
    expect(launchModel(models, selection)?.selection).toEqual(expected);
  });
  it("offers nothing when no provider is available", () => {
    expect(launchModel([], { instanceId: "claude", model: "opus" })).toBeUndefined();
  });
});

describe("Watch reply model", () => {
  const current = { instanceId: "claude", model: "opus", options: [1] };
  it.each([
    ["keeps the thread's model when none is picked", undefined, undefined],
    ["keeps the thread's model when it is picked again", option("claude", "opus"), undefined],
    [
      "keeps provider options for a model on the same provider",
      option("claude", "haiku"),
      { instanceId: "claude", model: "haiku", options: [1] },
    ],
    [
      "drops provider options when the provider changes",
      option("codex-work", "sol"),
      { instanceId: "codex-work", model: "sol" },
    ],
  ])("%s", (_, picked, expected) => {
    expect(replyModel(current, picked)).toEqual(expected);
  });
});

describe("Watch last-used model", () => {
  const thread = (model: string, at: number, extra: object = {}) => ({
    projectId: "p",
    lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: "t" },
    archivedAt: null,
    modelSelection: { instanceId: "claude", model },
    createdAt: DateTime.makeUnsafe(0),
    latestUserAuthoredMessageAt: DateTime.makeUnsafe(at),
    ...extra,
  });
  it("ignores agent-started chats and other projects", () => {
    const used = lastUsed(
      [
        thread("haiku", 1),
        thread("sonnet", 2),
        thread("opus", 3, { delegatedFrom: { environmentId: "e", threadId: "x", title: "x" } }),
        thread("opus", 4, {
          lineage: { parentThreadId: "t", relationshipToParent: "subagent", rootThreadId: "t" },
        }),
        thread("opus", 5, { projectId: "other" }),
        thread("opus", 6, { archivedAt: DateTime.makeUnsafe(7) }),
      ] as never,
      "p",
    );
    expect(used?.selection.model).toBe("sonnet");
  });
});

describe("Watch chat nesting", () => {
  const row = (id: string, parent: { threadId: string; kind: string } | null) =>
    ({
      id: `e:${id}`,
      environmentId: "e",
      threadId: id,
      title: id,
      status: "ready",
      shelf: "active",
      environment: "Mac",
      parent: parent && { environmentId: "e", ...parent },
    }) as never;
  it("folds children under a listed parent and keeps orphaned delegated work", () => {
    const rows = nestChildren([
      row("parent", null),
      row("sub", { threadId: "parent", kind: "subagent" }),
      row("task", { threadId: "parent", kind: "delegated" }),
      row("orphan-task", { threadId: "gone", kind: "delegated" }),
      row("orphan-sub", { threadId: "gone", kind: "subagent" }),
    ]);
    expect(rows.map((r) => [r.threadId, r.children.map((c) => c.threadId)])).toEqual([
      ["parent", ["sub", "task"]],
      ["orphan-task", []],
    ]);
  });
});
