import {
  nextSensoneoFilter,
  parseSensoneoFilter,
  type SensoneoFilter,
} from "@t3tools/client-runtime/sensoneo-filter";
import type { EnvironmentId, SidebarProjectGroupingMode } from "@t3tools/contracts";
import { DEFAULT_SIDEBAR_PROJECT_SORT_ORDER } from "@t3tools/contracts";
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/reactivity";
import {
  createContext,
  createElement,
  useContext,
  useMemo,
  useState,
  type PropsWithChildren,
} from "react";

import type { ThreadListFilters } from "../../persistence/mobile-preferences";
import { saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { MessageResolver } from "../../i18n/messages";
import {
  buildHomeProjectScopes,
  resolveHomeProjectFilterScope,
  resolveHomeProjectFilterScopes,
  type HomeProjectSortOrder,
} from "./homeThreadList";

export interface HomeListOptions {
  readonly sensoneoFilter: SensoneoFilter;
  readonly selectedEnvironmentIds: readonly EnvironmentId[];
  readonly selectedProjectKeys: readonly string[];
  readonly projectSortOrder: HomeProjectSortOrder;
}

export interface ResolvedHomeListOptions extends HomeListOptions {
  readonly projectGroupingMode: SidebarProjectGroupingMode;
}

function defaultHomeListOptions(filters?: ThreadListFilters): HomeListOptions {
  return {
    sensoneoFilter: parseSensoneoFilter(filters?.sensoneoFilter),
    selectedEnvironmentIds: filters?.environmentIds ?? [],
    selectedProjectKeys: filters?.projectKeys ?? [],
    projectSortOrder:
      DEFAULT_SIDEBAR_PROJECT_SORT_ORDER === "manual"
        ? "updated_at"
        : DEFAULT_SIDEBAR_PROJECT_SORT_ORDER,
  };
}

function toggled<T>(values: readonly T[], value: T | null) {
  if (value === null) return [];
  return values.includes(value) ? values.filter((item) => item !== value) : [...values, value];
}

type UpdateOptions = (current: HomeListOptions) => Partial<HomeListOptions>;

interface HomeListOptionsContextValue {
  readonly options: HomeListOptions;
  readonly updateOptions: (patch: UpdateOptions) => void;
  readonly projectGroupingMode: SidebarProjectGroupingMode;
}

const HomeListOptionsContext = createContext<HomeListOptionsContextValue | null>(null);

export function HomeListOptionsProvider({
  children,
  projectGroupingMode,
  savedFilters,
}: PropsWithChildren<{
  readonly projectGroupingMode: SidebarProjectGroupingMode;
  readonly savedFilters?: ThreadListFilters | undefined;
}>) {
  const registry = useContext(RegistryContext);
  const [optionsAtom] = useState(() => Atom.make(defaultHomeListOptions(savedFilters)));
  const options = useAtomValue(optionsAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  // Only the scope persists; the sort order is per session. Updates read the
  // registry, so several in one event each build on the last and save it.
  const updateOptions = (patch: UpdateOptions) => {
    const current = registry.get(optionsAtom);
    const next = { ...current, ...patch(current) };
    registry.set(optionsAtom, next);
    if (
      next.sensoneoFilter !== current.sensoneoFilter ||
      next.selectedEnvironmentIds !== current.selectedEnvironmentIds ||
      next.selectedProjectKeys !== current.selectedProjectKeys
    ) {
      void savePreferences({
        threadListFilters: {
          sensoneoFilter: next.sensoneoFilter,
          environmentIds: next.selectedEnvironmentIds,
          projectKeys: next.selectedProjectKeys,
        },
      });
    }
  };
  const value = { options, updateOptions, projectGroupingMode };
  return createElement(HomeListOptionsContext, { value }, children);
}

export function useHomeListOptions(
  availableEnvironmentIds: ReadonlySet<EnvironmentId>,
  projects: readonly EnvironmentProject[],
  messages?: MessageResolver,
) {
  const shared = useContext(HomeListOptionsContext);
  const [localOptions, setLocalOptions] = useState<HomeListOptions>(defaultHomeListOptions);
  const options = shared?.options ?? localOptions;
  const updateOptions =
    shared?.updateOptions ??
    ((patch: UpdateOptions) => setLocalOptions((current) => ({ ...current, ...patch(current) })));
  const projectGroupingMode = shared?.projectGroupingMode ?? "repository";
  const resolvedOptions: ResolvedHomeListOptions = {
    ...options,
    selectedEnvironmentIds: options.selectedEnvironmentIds.filter((id) =>
      availableEnvironmentIds.has(id),
    ),
    projectGroupingMode,
  };

  const projectScopes = useMemo(
    () => buildHomeProjectScopes({ projects, environmentId: null, projectGroupingMode }, messages),
    [projects, projectGroupingMode, messages],
  );
  const selectedProjectKeys = resolveHomeProjectFilterScopes(
    projectScopes,
    projects,
    resolvedOptions,
  ).map((scope) => scope.key);

  const setSelectedEnvironmentId = (value: EnvironmentId | null) => {
    updateOptions((current) => ({
      selectedEnvironmentIds: toggled(current.selectedEnvironmentIds, value),
    }));
  };
  const setSelectedProjectKey = (value: string | null) => {
    updateOptions((current) => {
      // Older filters can name the same group by separate physical project keys.
      const keys = current.selectedProjectKeys.map(
        (key) =>
          resolveHomeProjectFilterScope(projectScopes, projects, projectGroupingMode, key)?.key ??
          key,
      );
      return { selectedProjectKeys: toggled([...new Set(keys)], value) };
    });
  };
  const setProjectSortOrder = (value: HomeProjectSortOrder) => {
    updateOptions(() => ({ projectSortOrder: value }));
  };
  return {
    options: resolvedOptions,
    projectScopes,
    selectedProjectKeys,
    setSelectedEnvironmentId,
    setSelectedProjectKey,
    setProjectSortOrder,
  } as const;
}

export function useSensoneoFilter() {
  const shared = useContext(HomeListOptionsContext);
  return {
    mode: shared?.options.sensoneoFilter ?? "all",
    cycle: () =>
      shared?.updateOptions((current) => ({
        sensoneoFilter: nextSensoneoFilter(current.sensoneoFilter),
      })),
  };
}
