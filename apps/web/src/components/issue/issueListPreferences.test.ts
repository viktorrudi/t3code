import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { readIssueListPreferences, writeIssueListPreferences } from "./issueListPreferences";

function store(initial?: string) {
  const values = new Map(initial === undefined ? [] : [["t3.issues.preferences", initial]]);
  vi.stubGlobal("window", {
    localStorage: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => void values.set(key, value),
    },
  });
}

afterEach(() => vi.unstubAllGlobals());

describe("issue list preferences", () => {
  it("opens Releases until Tickets is chosen, then keeps that choice", () => {
    store();
    expect(readIssueListPreferences().delivery).toBe(true);

    // Stored before Tickets was written explicitly: the tab moves, the filters stay.
    store(JSON.stringify({ who: "assigned", status: "all", q: "crash" }));
    const migrated = readIssueListPreferences();
    expect(migrated).toEqual({ delivery: true, who: "assigned", status: "all", q: "crash" });

    writeIssueListPreferences({ ...migrated, delivery: false });
    expect(readIssueListPreferences()).toEqual({ ...migrated, delivery: false });

    writeIssueListPreferences({ ...migrated, delivery: true });
    expect(readIssueListPreferences().delivery).toBe(true);
  });
});
