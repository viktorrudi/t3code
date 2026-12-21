import { describe, expect, it } from "vite-plus/test";

import { parseEntryFile, parseProjectsFile, serializeEntry } from "./memoryFiles.ts";

const RULE = `---
id: m-20261221-3f9a2c
kind: rule
status: active
source: user
created: 2026-12-21
updated: 2026-12-21
why: Said on DRSI-8819.
---
Never open backend PRs, not even drafts.
`;

describe("parseEntryFile", () => {
  it("reads an entry, takes its location from the folder and round-trips", () => {
    const parsed = parseEntryFile("work/sensoneo-frontend/m-20261221-3f9a2c.md", RULE);
    expect(parsed).toEqual({
      _tag: "entry",
      entry: {
        id: "m-20261221-3f9a2c",
        location: "work/sensoneo-frontend",
        kind: "rule",
        status: "active",
        source: "user",
        created: "2026-12-21",
        updated: "2026-12-21",
        why: "Said on DRSI-8819.",
        text: "Never open backend PRs, not even drafts.",
      },
    });
    if (parsed._tag !== "entry") return;
    expect(
      parseEntryFile("work/sensoneo-frontend/m-20261221-3f9a2c.md", serializeEntry(parsed.entry)),
    ).toEqual(parsed);
  });

  it.each([
    ["a file outside a memory folder", "notes/m-20261221-3f9a2c.md", RULE],
    ["an unknown domain", "team/_all/m-20261221-3f9a2c.md", RULE],
    ["a name that differs from the id", "personal/_all/m-other-1234.md", RULE],
    ["active inbox content", "inbox/m-20261221-3f9a2c.md", RULE],
    ["an unknown kind", "personal/_all/m-20261221-3f9a2c.md", RULE.replace("rule", "policy")],
    ["missing frontmatter", "personal/_all/m-20261221-3f9a2c.md", "Just text"],
    [
      "an empty body",
      "personal/_all/m-20261221-3f9a2c.md",
      RULE.split("---\n").slice(0, 2).join("---\n") + "---\n",
    ],
  ])("rejects %s", (_name, path, content) => {
    expect(parseEntryFile(path, content)._tag).toBe("invalid");
  });

  it("keeps inbox suggestions with their target", () => {
    const parsed = parseEntryFile(
      "inbox/m-20261221-3f9a2c.md",
      RULE.replace("status: active", "status: pending\ntarget: personal/t3code"),
    );
    expect(parsed).toMatchObject({
      _tag: "entry",
      entry: { location: "inbox", status: "pending", target: "personal/t3code" },
    });
  });
});

describe("parseProjectsFile", () => {
  const project = (slug: string) => ({
    slug,
    title: slug,
    domain: "personal",
    match: { repositories: [], titles: [slug] },
  });

  it("rejects repeated slugs so a binding is never ambiguous", () => {
    expect(
      parseProjectsFile(JSON.stringify({ version: 1, projects: [project("a"), project("a")] })),
    ).toMatchObject({ _tag: "invalid" });
    expect(
      parseProjectsFile(JSON.stringify({ version: 1, projects: [project("a"), project("b")] })),
    ).toMatchObject({ _tag: "projects" });
  });
});
