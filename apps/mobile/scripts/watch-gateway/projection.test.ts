import { describe, expect, it } from "vite-plus/test";
import { waitingDescendants } from "./projection.ts";

const row = (id: string, status: string, parent?: string) =>
  ({
    id: `env:${id}`,
    status,
    parent: parent ? { environmentId: "env", threadId: parent, kind: "subagent" } : null,
  }) as never;

describe("waitingDescendants", () => {
  it("finds questions from subagents at any depth, so the parent chat can answer them", () => {
    const rows = [
      row("parent", "input"),
      row("child", "working", "parent"),
      row("grandchild", "input", "child"),
      row("sibling", "approval", "parent"),
      row("done", "ready", "parent"),
      row("other", "input", "elsewhere"),
    ];
    expect(waitingDescendants(rows, rows[0]!).map((r: { id: string }) => r.id)).toEqual([
      "env:grandchild",
      "env:sibling",
    ]);
  });
});
