import type { MemoryEntry, MemoryProject } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  budgetAfter,
  memoryInstructionText,
  resolveMemoryProject,
  sessionEntries,
} from "./memoryRouting.ts";

const projects: ReadonlyArray<MemoryProject> = [
  {
    slug: "t3code",
    title: "T3 Code",
    domain: "personal",
    match: { repositories: ["github.com/viktorrudi/t3code"], titles: ["T3 Code"] },
  },
  {
    slug: "sensoneo-frontend",
    title: "Sensoneo",
    domain: "work",
    match: {
      repositories: ["dev.azure.com/sensoneo/sensoneo-frontend/_git/sensoneo-frontend"],
      titles: ["Sensoneo"],
    },
  },
];

let next = 0;
const entry = (
  location: MemoryEntry["location"],
  text: string,
  extra: Partial<MemoryEntry> = {},
): MemoryEntry => ({
  id: `m-test-${String(next++).padStart(4, "0")}`,
  location,
  kind: "rule",
  status: "active",
  source: "user",
  text,
  created: "2026-12-21",
  updated: "2026-12-21",
  ...extra,
});

const everywhere = { machines: ["agents-linux"], providers: ["claude"] };

describe("resolveMemoryProject", () => {
  it("prefers the repository, falls back to the title, and leaves unknown projects unbound", () => {
    expect(
      resolveMemoryProject(projects, {
        repositoryKey: "github.com/viktorrudi/t3code",
        title: "Renamed",
      })?.slug,
    ).toBe("t3code");
    expect(resolveMemoryProject(projects, { repositoryKey: null, title: " sensoneo " })?.slug).toBe(
      "sensoneo-frontend",
    );
    expect(resolveMemoryProject(projects, { repositoryKey: null, title: "No project" })).toBe(null);
  });
});

describe("sessionEntries", () => {
  const entries = [
    entry("personal/_all", "Personal everywhere"),
    entry("personal/t3code", "T3 only"),
    entry("work/_all", "Work everywhere"),
    entry("work/sensoneo-frontend", "Sensoneo only"),
    entry("inbox", "Pending", { status: "pending", target: "personal/_all" }),
    entry("personal/_all", "Retired", { status: "retired" }),
    entry("personal/_all", "Mac only", { machines: ["viktor-mac"] }),
    entry("personal/_all", "Codex only", { providers: ["codex"] }),
  ];
  const texts = (project: MemoryProject | null) =>
    sessionEntries(entries, project, everywhere).flatMap((group) =>
      group.entries.map((item) => item.text),
    );

  it("never gives work memory to a personal or unbound session", () => {
    expect(texts(projects[0]!)).toEqual(["Personal everywhere", "T3 only"]);
    expect(texts(null)).toEqual(["Personal everywhere"]);
  });

  it("gives a work session personal-wide, work-wide and its own project memory", () => {
    expect(texts(projects[1]!)).toEqual([
      "Personal everywhere",
      "Work everywhere",
      "Sensoneo only",
    ]);
  });
});

describe("budgetAfter", () => {
  it("counts a personal-wide rule against every project and an unbound session", () => {
    const entries = [
      entry("personal/_all", "x".repeat(1000)),
      entry("work/sensoneo-frontend", "y".repeat(1500)),
      entry("personal/t3code", "z".repeat(200)),
    ];
    expect(budgetAfter([entry("work/_all", "界")], [], "work/_all").bytes).toBe(3);
    expect(budgetAfter(entries, projects, "personal/_all")).toEqual({
      bytes: 2500,
      label: "Sensoneo",
    });
    expect(budgetAfter(entries, projects, "personal/t3code")).toEqual({
      bytes: 1200,
      label: "T3 Code",
    });
  });
});

describe("memoryInstructionText", () => {
  it("keeps instructions stable as searchable notes change", () => {
    const groups = sessionEntries(
      [
        entry("personal/_all", "Keep answers short", { why: "Asked repeatedly." }),
        entry("personal/t3code", "Fork code goes in small modules"),
        entry("personal/t3code", "Migration ids collide upstream", { kind: "note" }),
      ],
      projects[0]!,
      everywhere,
    );
    const text = memoryInstructionText({ projects, groups });
    expect(text).toContain("All projects:\n- Keep answers short (Why: Asked repeatedly.)");
    expect(text).toContain("T3 Code:\n- Fork code goes in small modules");
    expect(text).toContain("memory_search");
    const rulesOnly = groups.map((group) => ({
      ...group,
      entries: group.entries.filter((item) => item.kind === "rule"),
    }));
    expect(memoryInstructionText({ projects, groups: rulesOnly })).toBe(text);
    expect(memoryInstructionText({ projects, groups: sessionEntries([], null, everywhere) })).toBe(
      null,
    );
  });
});
