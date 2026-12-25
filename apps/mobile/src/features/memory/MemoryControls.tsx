import type { MemorySnapshot } from "@t3tools/contracts";
import { useGT, useLocale } from "gt-react-native";
import { useState, type ReactNode } from "react";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Menu } from "../../components/ui/Menu";
import type { MenuProps } from "../../components/ui/Menu.types";
import { ProjectFavicon } from "../../components/ProjectFavicon";
import { cn } from "../../lib/cn";
import { tryCopyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { ruleBudget } from "@t3tools/client-runtime/memory";
import type { useMemory } from "./useMemory";

type Memory = ReturnType<typeof useMemory>;
export type MemoryScopeChoice = Memory["scopes"][number];
type Choice<T extends string = string> = { readonly value: T; readonly label: string };

/** Menu items for a single choice; ids are positions, since a value can be empty. */
export function choiceActions(choices: readonly Choice[], value: string): MenuProps["actions"] {
  return choices.map((choice, index) => ({
    id: String(index),
    title: choice.label,
    state: choice.value === value ? "on" : "off",
  }));
}

export function ScopeIcon(props: {
  readonly scope: MemoryScopeChoice | undefined;
  readonly size: number;
}) {
  const { scope, size } = props;
  const project = scope?.project;
  return (
    // The scope's name is always beside its icon.
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {project ? (
        <ProjectFavicon
          environmentId={project.environmentId}
          faviconPath={project.faviconPath}
          projectIcon={project.projectIcon}
          projectTitle={project.title}
          size={size}
          workspaceRoot={project.workspaceRoot}
        />
      ) : (
        <SymbolView
          name={
            scope?.value === "personal/_all"
              ? "globe"
              : scope?.value === "work/_all"
                ? { ios: "briefcase", android: "build" }
                : "folder"
          }
          size={size}
          tintColorClassName="accent-icon-muted"
          type="monochrome"
        />
      )}
    </View>
  );
}

/** A form field that opens a native menu of choices. */
export function PickerField(props: {
  readonly label: string;
  readonly placeholder: string;
  readonly choices: readonly Choice[];
  readonly value: string;
  readonly icon?: ReactNode;
  readonly onChange: (value: string) => void;
}) {
  const selected = props.choices.find((choice) => choice.value === props.value);
  return (
    <Menu
      title={props.label}
      actions={choiceActions(props.choices, props.value)}
      onPressAction={({ nativeEvent }) => {
        const choice = props.choices[Number(nativeEvent.event)];
        if (choice) props.onChange(choice.value);
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${props.label}, ${selected?.label ?? props.placeholder}`}
        className="min-h-13.5 flex-row items-center gap-3 rounded-2xl border border-input-border bg-input px-3.5 py-3 active:opacity-70"
      >
        {selected ? props.icon : null}
        <Text
          textRole="body"
          className={cn("min-w-0 flex-1", !selected && "text-placeholder")}
          numberOfLines={2}
        >
          {selected?.label ?? props.placeholder}
        </Text>
        <SymbolView name="chevron.down" size={12} tintColorClassName="accent-chevron" />
      </Pressable>
    </Menu>
  );
}

export function RuleBudget(props: {
  readonly snapshot: MemorySnapshot;
  readonly scopes: readonly MemoryScopeChoice[];
  readonly scope: string;
}) {
  const gt = useGT();
  const locale = useLocale();
  const budget = ruleBudget(props.snapshot, props.scope);
  if (!budget) return null;
  const total = props.snapshot.ruleBudgetBytes;
  const { used } = budget;
  const over = used > total;
  const filled = total > 0 ? Math.min(1, used / total) : 1;
  return (
    <View accessible className="gap-1.5">
      <View className="h-1 overflow-hidden rounded-full bg-subtle-strong">
        <View
          className={cn("h-full rounded-full", over ? "bg-warning-foreground" : "bg-primary")}
          style={{ width: `${filled * 100}%` }}
        />
      </View>
      <Text textRole="caption" className="text-foreground-muted">
        {gt("{project}: {used} of {total} rule bytes", {
          project: props.scopes.find((item) => item.value === budget.scope)?.label ?? budget.scope,
          used: used.toLocaleString(locale),
          total: total.toLocaleString(locale),
        })}
      </Text>
      {over ? (
        <Text textRole="caption" className="text-warning-foreground">
          {gt("With this many rules, agents may miss some. Retire some or turn them into notes.")}
        </Text>
      ) : null}
    </View>
  );
}

export function MemoryWarning(props: { readonly warning: Memory["warnings"][number] }) {
  const gt = useGT();
  const { label, message, prompt } = props.warning;
  // Keyed by the prompt, so a new problem offers a fresh copy.
  const [copy, setCopy] = useState<{ prompt: string; copied: boolean } | null>(null);
  const state = copy?.prompt !== prompt ? "idle" : copy.copied ? "copied" : "failed";
  return (
    <View className="gap-3 rounded-2xl border border-warning-border bg-warning p-3.5">
      <View className="flex-row items-start gap-3">
        <View className="pt-0.5">
          <SymbolView
            name="exclamationmark.triangle"
            size={16}
            tintColorClassName="accent-warning-foreground"
          />
        </View>
        <View className="min-w-0 flex-1 gap-0.5" accessible accessibilityRole="alert">
          <Text textRole="footnote" className="font-t3-medium text-warning-foreground">
            {label}
          </Text>
          <Text textRole="footnote" className="text-warning-foreground">
            {message}
          </Text>
        </View>
      </View>
      <Button
        size="compact"
        icon={state === "copied" ? "checkmark" : "doc.on.doc"}
        label={
          state === "copied"
            ? gt("Copied")
            : state === "failed"
              ? gt("Failed to copy")
              : gt("Copy debug prompt")
        }
        accessibilityHint={gt("Paste it into a chat to have an agent repair memory sync.")}
        onPress={async () => {
          const copied = await tryCopyTextWithHaptic(prompt, { target: "memory repair prompt" });
          setCopy({ prompt, copied });
        }}
      />
    </View>
  );
}
