import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { MemoryProject, MemorySnapshot } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { BriefcaseBusinessIcon, FolderIcon, GlobeIcon } from "lucide-react";
import type { ReactNode } from "react";
import { ProjectFavicon } from "~/components/ProjectFavicon";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { bindingFor, projectScope, ruleBudget } from "./memory.logic";

export type Choice<T extends string = string> = { value: T; label: string; icon?: ReactNode };

export function ChoiceLabel({ choice }: { choice: Choice }) {
  return (
    <span className="flex min-w-0 items-center gap-2">
      {choice.icon}
      <span className="truncate">{choice.label}</span>
    </span>
  );
}

export function Picker<T extends string>({
  label,
  value,
  choices,
  onChange,
  size = "default",
}: {
  label: string;
  value: T;
  choices: readonly Choice<T>[];
  onChange: (value: T) => void;
  size?: "default" | "xs";
}) {
  const selected = choices.find((item) => item.value === value);
  return (
    <Select<T>
      value={value}
      onValueChange={(next) => {
        if (next !== null) onChange(next);
      }}
    >
      <SelectTrigger aria-label={label} size={size} className="w-full min-w-0">
        <SelectValue>{selected ? <ChoiceLabel choice={selected} /> : label}</SelectValue>
      </SelectTrigger>
      <SelectPopup alignItemWithTrigger={false}>
        {choices.map((item) => (
          <SelectItem key={item.value} value={item.value} label={item.label}>
            <ChoiceLabel choice={item} />
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}

export function bindingKey(project: EnvironmentProject) {
  const repository = project.repositoryIdentity?.canonicalKey;
  return repository
    ? "repo:" + repository.trim().toLowerCase()
    : "title:" + project.title.trim().toLowerCase();
}

export function useMemoryProjects(
  projects: readonly MemoryProject[],
  local: readonly EnvironmentProject[],
) {
  const gt = useGT();
  const bindings = local.map((project) => ({
    project,
    memory: bindingFor(projects, project.title, project.repositoryIdentity?.canonicalKey),
  }));
  const scopes = [
    { value: "personal/_all", label: gt("All sessions"), icon: <GlobeIcon /> },
    { value: "work/_all", label: gt("All work sessions"), icon: <BriefcaseBusinessIcon /> },
    ...projects.map((memory) => {
      const match = bindings.find((item) => item.memory === memory);
      return {
        value: projectScope(memory),
        label: `${memory.title} · ${memory.domain === "work" ? gt("Work") : gt("Personal")}`,
        icon: match ? (
          <ProjectFavicon project={match.project} className="size-4 shrink-0" />
        ) : (
          <FolderIcon />
        ),
      };
    }),
  ];
  const unbound = new Map<string, EnvironmentProject>();
  for (const { memory, project } of bindings) {
    if (!memory) unbound.set(bindingKey(project), project);
  }
  return { scopes, unbound: [...unbound.values()] };
}

export function RuleBudget({
  snapshot,
  scope,
  scopes,
}: {
  snapshot: MemorySnapshot;
  scope: string;
  scopes: readonly Choice[];
}) {
  const gt = useGT();
  const budget = ruleBudget(snapshot, scope);
  if (!budget) return null;
  const { remaining } = budget;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
      <meter
        aria-label={gt("Rule")}
        className="h-2 w-24"
        min={0}
        max={snapshot.ruleBudgetBytes}
        value={snapshot.ruleBudgetBytes - remaining}
      />
      <span className="wrap-anywhere">
        {gt("{remaining} of {total} rule bytes left", {
          remaining,
          total: snapshot.ruleBudgetBytes,
        })}{" "}
        · {scopes.find((item) => item.value === budget.scope)?.label}
      </span>
      {remaining <= 0 && (
        <span className="text-warning-foreground">
          {gt("Retire a rule or turn it into a note to make room.")}
        </span>
      )}
    </div>
  );
}
