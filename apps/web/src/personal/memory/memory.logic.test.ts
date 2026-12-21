import { MEMORY_RULE_BUDGET_BYTES, type MemoryEntry, type MemoryProject } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import {
  memoryDate,
  bindingFor,
  filterByScope,
  ruleBudget,
  scopeFor,
  swipeAxis,
  swipeDecision,
} from "./memory.logic";

const projects: MemoryProject[] = [
  { domain: "personal", slug: "app", title: "App", match: { repositories: [], titles: ["App"] } },
  {
    domain: "work",
    slug: "team",
    title: "Team",
    match: { repositories: ["git.example/team"], titles: [] },
  },
];
const rule: MemoryEntry = {
  id: "m-1234",
  location: "personal/_all",
  kind: "rule",
  status: "active",
  source: "user",
  text: "é",
  created: "2026-01-01",
  updated: "2026-01-01",
};

describe("memory review", () => {
  it("uses repository identity ahead of a conflicting display title", () => {
    expect(bindingFor(projects, "App", "GIT.EXAMPLE/team")).toBe(projects[1]);
    expect(bindingFor(projects, " app ")).toBe(projects[0]);
    expect(bindingFor(projects, "Other")).toBeUndefined();
  });

  it("shows the tightest affected session for shared rules, including inherited UTF-8 bytes", () => {
    const pending = { ...rule, location: "inbox", target: "work/team", status: "pending" } as const;
    const snapshot = {
      projects,
      ruleBudgetBytes: MEMORY_RULE_BUDGET_BYTES,
      entries: [
        rule,
        { ...rule, location: "work/_all", why: "why" },
        { ...rule, location: "work/team" },
        { ...rule, location: "personal/app", text: "abc" },
        pending,
      ],
    };
    expect(filterByScope(snapshot.entries, projects, "work/team")).toEqual([
      rule,
      snapshot.entries[1],
      snapshot.entries[2],
      pending,
    ]);
    expect(filterByScope(snapshot.entries, projects, "personal/app")).toEqual([
      rule,
      snapshot.entries[3],
    ]);
    expect(scopeFor(pending)).toBe("work/team");
    expect(scopeFor({ ...rule, location: "inbox" })).toBeUndefined();
    expect(ruleBudget(snapshot, "personal/_all")).toMatchObject({
      scope: "work/team",
      remaining: MEMORY_RULE_BUDGET_BYTES - 10,
    });
    expect(ruleBudget(snapshot, "personal/app")?.remaining).toBe(MEMORY_RULE_BUDGET_BYTES - 5);
    expect(ruleBudget({ ...snapshot, projects: [] }, "work/_all")?.remaining).toBe(
      MEMORY_RULE_BUDGET_BYTES - 8,
    );
  });

  it("counts calendar days across month boundaries and preserves the exact date", () => {
    expect(memoryDate("2026-03-01", "2026-03-01", "en").label).toBe("today");
    expect(memoryDate("2026-02-28", "2026-03-01", "en").label).toBe("yesterday");
    expect(memoryDate("2026-02-27", "2026-03-01", "en")).toEqual({
      label: "2 days ago",
      full: "February 27, 2026",
    });
    expect(memoryDate("2025-01-01", "2026-03-01", "en").label).toContain("2025");
  });

  it("requires a deliberate horizontal swipe and never enables a rule by gesture", () => {
    expect(swipeDecision(110, 20)).toBe("note");
    expect(swipeDecision(-100, 8)).toBe("dismiss");
    expect(swipeDecision(-90, 0)).toBeNull();
    expect(swipeDecision(120, -80)).toBeNull();
    expect(swipeAxis(6, 2)).toBeNull();
    expect(swipeAxis(14, 4)).toBe("x");
    expect(swipeAxis(12, 9)).toBe("y");
  });
});
