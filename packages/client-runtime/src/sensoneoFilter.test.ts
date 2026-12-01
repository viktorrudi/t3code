import { expect, it } from "vite-plus/test";
import {
  isSensoneoProject,
  nextSensoneoFilter,
  parseSensoneoFilter,
  sensoneoProjectScope,
} from "./sensoneoFilter.ts";

it("filters qualified projects across environments without widening an empty intersection", () => {
  const projects = [
    { environmentId: "laptop", id: "same", title: "Sensoneo" },
    { environmentId: "hub", id: "same", title: "Personal" },
    { environmentId: "hub", id: "work", title: "Sensoneo Frontend" },
  ];
  expect([...sensoneoProjectScope(projects, "only", null)!]).toEqual(["laptop:same", "hub:work"]);
  expect([...sensoneoProjectScope(projects, "exclude", null)!]).toEqual(["hub:same"]);
  expect(sensoneoProjectScope(projects, "only", new Set(["hub:same"]))).toEqual(new Set());
  const empty = new Set<string>();
  expect(sensoneoProjectScope(projects, "all", empty)).toBe(empty);
  expect(sensoneoProjectScope(projects, "all", null)).toBeNull();
});

it("prefers repository identity over renamed titles and only falls back when identity is absent", () => {
  const canonicalKey = "dev.azure.com/sensoneo/sensoneo-frontend/_git/sensoneo-frontend";
  expect(isSensoneoProject({ title: "Renamed", repositoryIdentity: { canonicalKey } })).toBe(true);
  expect(
    isSensoneoProject({
      title: "Sensoneo",
      repositoryIdentity: { canonicalKey: "github.com/other/project" },
    }),
  ).toBe(false);
  expect(isSensoneoProject({ title: "  Sensoneo Frontend " })).toBe(true);
  expect(isSensoneoProject({ title: "Sensoneo notes" })).toBe(false);
  expect(nextSensoneoFilter(nextSensoneoFilter(nextSensoneoFilter("all")))).toBe("all");
  expect(parseSensoneoFilter("unknown")).toBe("all");
});
