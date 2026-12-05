import { expect, it } from "vite-plus/test";
import { rankSlashSkillItems } from "./composerSlashSkillSearch";

it("places the best name match first, which is the item inserted on Return", () => {
  const items = [
    { type: "slash-command", label: "/slow-work" },
    {
      type: "skill",
      label: "skill:workstation",
      skill: { name: "workstation", path: "/skills/workstation", enabled: true },
    },
    { type: "slash-command", label: "/wo" },
  ];
  expect(rankSlashSkillItems(items, "wo").map((item) => item.label)).toEqual([
    "/wo",
    "skill:workstation",
    "/slow-work",
  ]);
  expect(rankSlashSkillItems(items, "")).toEqual(items);
});
