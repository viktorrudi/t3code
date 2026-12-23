import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { EnvironmentMachineSymbol } from "../../components/EnvironmentMachineSymbol";
import { ProjectFavicon } from "../../components/ProjectFavicon";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { SelectionRow } from "../../components/ui/SelectionRow";
import { Sheet } from "../../components/ui/Sheet";
import { cn } from "../../lib/cn";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { threadListEnvironmentsAtom } from "../../state/presentation";
import type {
  HomeListFilterMenuEnvironment,
  HomeListFilterMenuProject,
} from "./home-list-filter-menu";
import { SensoneoFilterButton } from "./SensoneoFilterButton";

/** Icons the button shows before the rest collapse into a count. */
const MAX_BUTTON_ICONS = 4;

function EnvironmentIcon(props: { readonly environmentId: EnvironmentId; readonly size: number }) {
  const machines = useAtomValue(threadListEnvironmentsAtom).machineByEnvironmentId;
  return (
    <EnvironmentMachineSymbol
      kind={machines.get(props.environmentId) ?? "server"}
      size={props.size}
      tintColorClassName="accent-icon-muted"
    />
  );
}

function ProjectIcon(props: { readonly option: HomeListFilterMenuProject; readonly size: number }) {
  const { project } = props.option;
  return project ? (
    <ProjectFavicon
      environmentId={project.environmentId}
      faviconPath={project.faviconPath}
      projectIcon={project.projectIcon}
      projectTitle={project.title}
      size={props.size}
      workspaceRoot={project.workspaceRoot}
    />
  ) : (
    <SymbolView name="folder" size={props.size} tintColorClassName="accent-icon-muted" />
  );
}

export function ThreadListFilters(props: {
  readonly environments: ReadonlyArray<HomeListFilterMenuEnvironment>;
  readonly projects: ReadonlyArray<HomeListFilterMenuProject>;
  readonly selectedEnvironmentIds: readonly EnvironmentId[];
  readonly selectedProjectKeys: readonly string[];
  /** Adds or removes one environment; null clears them all. */
  readonly onEnvironmentChange: (environmentId: EnvironmentId | null) => void;
  /** Adds or removes one project; null clears them all. */
  readonly onProjectChange: (projectKey: string | null) => void;
  /** List padding the row bleeds through so it starts where row content does. */
  readonly gutter: number;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const environments = props.environments.filter((environment) =>
    props.selectedEnvironmentIds.includes(environment.environmentId),
  );
  const projects = props.projects.filter((project) =>
    props.selectedProjectKeys.includes(project.key),
  );
  const icons = [
    ...environments.map((environment) => (
      <EnvironmentIcon
        key={`environment:${environment.environmentId}`}
        environmentId={environment.environmentId}
        size={18}
      />
    )),
    ...projects.map((project) => (
      <ProjectIcon key={`project:${project.key}`} option={project} size={18} />
    )),
  ];
  const active = icons.length > 0;
  const shown = icons.length > MAX_BUTTON_ICONS ? icons.slice(0, MAX_BUTTON_ICONS - 1) : icons;
  const reset = () => {
    props.onEnvironmentChange(null);
    props.onProjectChange(null);
  };
  return (
    <View
      className="flex-row items-center gap-2 pb-2.5 pt-0.5"
      style={{ marginHorizontal: -props.gutter, paddingHorizontal: active ? 20 : 13 }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          active
            ? gt("Filter threads: {selected}", {
                selected: [...environments, ...projects].map((option) => option.label).join(", "),
              })
            : gt("Filter threads")
        }
        accessibilityState={{ expanded: open, selected: active }}
        className={cn(
          "h-8 min-w-8 flex-row items-center justify-center gap-1.5 rounded-full active:opacity-60",
          active && "bg-subtle px-2.5",
        )}
        hitSlop={6}
        onPress={() => setOpen(true)}
      >
        {active ? (
          <>
            {shown}
            {shown.length < icons.length ? (
              <Text className="text-xs font-t3-medium tabular-nums text-foreground-muted">
                +{icons.length - shown.length}
              </Text>
            ) : null}
          </>
        ) : (
          <SymbolView
            name="line.3.horizontal.decrease"
            size={18}
            tintColorClassName="accent-icon-muted"
          />
        )}
      </Pressable>
      <SensoneoFilterButton />
      {active ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt("Reset thread filters")}
          className="size-8 items-center justify-center active:opacity-60"
          hitSlop={6}
          onPress={reset}
        >
          <SymbolView name="xmark.circle.fill" size={18} tintColorClassName="accent-icon-muted" />
        </Pressable>
      ) : null}
      {open ? (
        <Sheet title={gt("Filter threads")} onClose={() => setOpen(false)}>
          <NativeScrollView
            className="flex-1"
            contentInsetAdjustmentBehavior="automatic"
            contentContainerClassName="gap-6 px-4 pb-8 pt-4"
          >
            <FilterGroup
              title={gt("Environments")}
              allLabel={gt("All environments")}
              options={props.environments.map((environment) => ({
                key: environment.environmentId,
                label: environment.label,
                icon: <EnvironmentIcon environmentId={environment.environmentId} size={22} />,
                selected: props.selectedEnvironmentIds.includes(environment.environmentId),
                onPress: () => props.onEnvironmentChange(environment.environmentId),
              }))}
              onClear={() => props.onEnvironmentChange(null)}
            />
            <FilterGroup
              title={gt("Projects")}
              allLabel={gt("All projects")}
              options={props.projects.map((project) => ({
                key: project.key,
                label: project.label,
                icon: <ProjectIcon option={project} size={22} />,
                selected: props.selectedProjectKeys.includes(project.key),
                onPress: () => props.onProjectChange(project.key),
              }))}
              onClear={() => props.onProjectChange(null)}
            />
          </NativeScrollView>
        </Sheet>
      ) : null}
    </View>
  );
}

function FilterGroup(props: {
  readonly title: string;
  readonly allLabel: string;
  readonly options: ReadonlyArray<{
    readonly key: string;
    readonly label: string;
    readonly icon: React.ReactNode;
    readonly selected: boolean;
    readonly onPress: () => void;
  }>;
  readonly onClear: () => void;
}) {
  return (
    <View>
      <Text
        accessibilityRole="header"
        className="px-4 pb-2 text-xs font-t3-medium text-foreground-muted"
      >
        {props.title}
      </Text>
      <SelectionRow
        title={props.allLabel}
        leading={
          <View className="w-[22px] items-center">
            <SymbolView
              name="line.3.horizontal.decrease"
              size={18}
              tintColorClassName="accent-icon-muted"
            />
          </View>
        }
        role="checkbox"
        selected={props.options.every((option) => !option.selected)}
        isFirst
        isLast={props.options.length === 0}
        onPress={props.onClear}
      />
      {props.options.map((option, index) => (
        <SelectionRow
          key={option.key}
          title={option.label}
          leading={<View className="w-[22px] items-center">{option.icon}</View>}
          role="checkbox"
          selected={option.selected}
          isLast={index === props.options.length - 1}
          onPress={option.onPress}
        />
      ))}
    </View>
  );
}
