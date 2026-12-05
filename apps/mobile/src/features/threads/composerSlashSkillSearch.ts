import type { ServerProviderSkill } from "@t3tools/contracts";

export function matchesSlashSkillQuery(skill: ServerProviderSkill, query: string): boolean {
  if (!skill.enabled) return false;
  const normalizedQuery = query.toLowerCase();
  const skillQuery =
    normalizedQuery === "skill"
      ? ""
      : normalizedQuery.startsWith("skill:")
        ? normalizedQuery.slice("skill:".length)
        : normalizedQuery;
  if (!skillQuery) return true;
  return [skill.name, skill.displayName, skill.shortDescription, skill.description].some((value) =>
    value?.toLowerCase().includes(skillQuery),
  );
}

export function rankSlashSkillItems<
  T extends { readonly label: string; readonly type: string; readonly skill?: ServerProviderSkill },
>(items: readonly T[], query: string): T[] {
  const q = query.toLowerCase().replace(/^skill:/, "");
  const score = (item: T) => {
    const name = (item.skill?.name ?? item.label.replace(/^\//, "")).toLowerCase();
    return name === q ? 0 : name.startsWith(q) ? 1 : name.includes(q) ? 2 : 3;
  };
  return [...items].sort((a, b) => score(a) - score(b));
}
