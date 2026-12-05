import Constants from "expo-constants";
import {
  resolveProviderSkillSourceKind,
  type ProviderSkillSourceKind,
} from "@t3tools/client-runtime/providerSkills";
import type {
  EnvironmentId,
  EnvironmentMachineKind,
  PullRequestContextMetadata,
  ScopedThreadRef,
  ServerProviderSkill,
  ServerProviderSlashCommand,
} from "@t3tools/contracts";
import type { MobileComposerTrigger } from "./mobileEnvironmentMentions";
import { msg, useMessages } from "gt-react-native";
import { memo } from "react";
import { Pressable, ScrollView, StyleSheet, View, type ViewStyle } from "react-native";

import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { ENVIRONMENT_MACHINE_SYMBOLS } from "../../components/EnvironmentMachineSymbol";
import { useComposerPopoverHost } from "./ComposerPopoverHost";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { PierreEntryIcon } from "../../components/PierreEntryIcon";
import { ProviderIcon } from "../../components/ProviderIcon";
import type { MessageResolver } from "../../i18n/messages";
import { cn } from "../../lib/cn";
import type { ModelOption } from "../../lib/modelOptions";
import { pullRequestStatus } from "../pull-requests/pullRequestStatus";
type ComposerTriggerKind = MobileComposerTrigger["kind"];

export type ComposerCommandItem =
  | {
      readonly id: string;
      readonly type: "pull-request";
      readonly pullRequest: PullRequestContextMetadata;
      readonly label: string;
      readonly description: string;
    }
  | {
      readonly id: string;
      readonly type: "path";
      readonly path: string;
      readonly kind: "file" | "directory";
      readonly label: string;
      readonly description: string;
    }
  | {
      readonly id: string;
      readonly type: "thread";
      readonly thread: ScopedThreadRef;
      readonly label: string;
      readonly description: string;
    }
  | {
      readonly id: string;
      readonly type: "environment";
      readonly environmentId: EnvironmentId;
      readonly machine: EnvironmentMachineKind;
      readonly label: string;
      readonly description: string;
    }
  | {
      readonly id: string;
      readonly type: "slash-command";
      readonly command: string;
      readonly label: string;
      readonly description: string;
    }
  | {
      readonly id: string;
      readonly type: "provider-slash-command";
      readonly command: ServerProviderSlashCommand;
      readonly label: string;
      readonly description: string;
    }
  | {
      readonly id: string;
      readonly type: "skill";
      readonly skill: ServerProviderSkill;
      readonly label: string;
      readonly description: string;
    }
  | {
      readonly id: string;
      readonly type: "model";
      readonly option: ModelOption;
      readonly label: string;
      readonly description: string;
    };

interface ComposerCommandPopoverProps {
  readonly items: ReadonlyArray<ComposerCommandItem>;
  readonly triggerKind: ComposerTriggerKind | null;
  readonly isLoading: boolean;
  readonly error?: string | null;
  readonly highlightDefault?: boolean;
  readonly searchKey?: string;
  readonly onSelect: (item: ComposerCommandItem) => void;
}

function PopoverSurface(props: { readonly children: React.ReactNode; readonly style?: ViewStyle }) {
  const baseStyle: ViewStyle = {
    borderRadius: 16,
    overflow: "hidden",
    ...props.style,
  };

  return (
    <GlassSurface
      glassEffectStyle="clear"
      tintColorClassName="accent-glass-surface"
      style={baseStyle}
    >
      {props.children}
    </GlassSurface>
  );
}

const SKILL_SOURCE_SYMBOL_BY_KIND: Record<ProviderSkillSourceKind, AppSymbolName> = {
  app: "square.grid.2x2",
  repo: "folder",
  project: "folder",
  personal: "person.crop.circle",
  system: "gearshape",
  other: "cube",
};

function itemIcon(item: ComposerCommandItem): AppSymbolName | null {
  switch (item.type) {
    case "pull-request":
      return pullRequestStatus(item.pullRequest).icon;
    case "slash-command":
    case "provider-slash-command":
      return "terminal";
    case "skill":
      return SKILL_SOURCE_SYMBOL_BY_KIND[resolveProviderSkillSourceKind(item.skill)];
    case "path":
    case "model":
      return null;
    case "thread":
      return "text.bubble";
    case "environment":
      return ENVIRONMENT_MACHINE_SYMBOLS[item.machine];
  }
}

function groupLabel(
  triggerKind: ComposerTriggerKind | null,
  items: ReadonlyArray<ComposerCommandItem>,
  resolve: MessageResolver,
): string | null {
  switch (triggerKind) {
    case "environment":
      return resolve(msg("Environments"));
    case "pull-request":
      return resolve(msg("Pull requests"));
    case "slash-command":
      return resolve(msg("Commands"));
    case "skill":
      return resolve(msg("Skills"));
    case "path":
      return items.every((item) => item.type === "path")
        ? resolve(msg("Files"))
        : resolve(msg("Mentions"));
    default:
      return null;
  }
}

function emptyText(
  triggerKind: ComposerTriggerKind | null,
  isLoading: boolean,
  resolve: MessageResolver,
): string {
  if (isLoading) {
    return triggerKind === "path" ? resolve(msg("Searching files…")) : resolve(msg("Loading…"));
  }
  switch (triggerKind) {
    case "pull-request":
      return resolve(msg("No matching pull requests."));
    case "environment":
    case "path":
      return resolve(msg("No matching mentions."));
    case "skill":
      return resolve(msg("No skills found."));
    case "slash-command":
      return resolve(msg("No matching commands."));
    default:
      return resolve(msg("No results."));
  }
}

const CommandRow = memo(function CommandRow(props: {
  readonly item: ComposerCommandItem;
  readonly onPress: () => void;
  readonly isLast: boolean;
  readonly isSlashSkill: boolean;
  readonly isDefault: boolean;
}) {
  const iconName = itemIcon(props.item);
  const twoLines = props.item.type === "skill" && Constants.expoConfig?.extra?.iosFork === true;

  return (
    <Pressable
      accessibilityRole="button"
      onPress={props.onPress}
      className={cn(
        "flex-row items-center gap-2.5 border-border px-3.5 py-2.5 active:opacity-60",
        props.isDefault && "bg-primary/15",
      )}
      style={{ borderBottomWidth: props.isLast ? 0 : StyleSheet.hairlineWidth }}
    >
      {props.item.type === "path" ? (
        <PierreEntryIcon path={props.item.path} kind={props.item.kind} size={16} />
      ) : props.item.type === "model" ? (
        <ProviderIcon
          iconUrl={props.item.option.providerIconUrl}
          provider={props.item.option.providerDriver}
          displayName={props.item.option.providerLabel}
          size={16}
        />
      ) : iconName ? (
        <SymbolView
          name={iconName}
          size={14}
          tintColorClassName={
            props.item.type === "pull-request"
              ? pullRequestStatus(props.item.pullRequest).tint
              : "accent-icon-subtle"
          }
          type="monochrome"
        />
      ) : null}
      <View className={twoLines ? "min-w-0 flex-1" : "min-w-0 flex-1 flex-row items-center gap-2"}>
        <Text
          ellipsizeMode="tail"
          className={cn(
            "text-base font-t3-medium text-foreground",
            twoLines ? "shrink" : "shrink-0",
            props.item.type === "thread" && "max-w-[45%]",
          )}
          numberOfLines={1}
        >
          {props.isSlashSkill && props.item.type === "skill" ? (
            <>
              <Text className="text-foreground-muted">skill:</Text>
              {props.item.skill.name}
            </>
          ) : (
            props.item.label
          )}
        </Text>
        {props.item.description ? (
          <Text
            className={cn("min-w-0 text-xs text-foreground-muted", !twoLines && "flex-1")}
            ellipsizeMode="tail"
            numberOfLines={1}
          >
            {props.item.description}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
});

export const ComposerCommandPopover = memo(function ComposerCommandPopover(
  props: ComposerCommandPopoverProps,
) {
  const m = useMessages();
  const host = useComposerPopoverHost();
  const label = groupLabel(props.triggerKind, props.items, m);

  return (
    <PopoverSurface
      style={
        Constants.expoConfig?.extra?.iosFork === true
          ? { maxHeight: Math.min(180, host?.availableHeight ?? 180) }
          : undefined
      }
    >
      {label ? (
        <View className="px-3.5 pt-2.5 pb-1">
          <Text className="text-3xs font-t3-bold tracking-[0.8px] uppercase text-foreground-muted">
            {label}
          </Text>
        </View>
      ) : null}
      {props.items.length > 0 ? (
        <ScrollView
          key={props.searchKey}
          className={Constants.expoConfig?.extra?.iosFork === true ? "shrink" : "max-h-[180px]"}
          keyboardShouldPersistTaps="always"
          showsVerticalScrollIndicator={false}
        >
          {props.items.map((item, index) => (
            <CommandRow
              key={item.id}
              item={item}
              onPress={() => props.onSelect(item)}
              isDefault={props.highlightDefault === true && index === 0}
              isLast={index === props.items.length - 1}
              isSlashSkill={props.triggerKind === "slash-command" && item.type === "skill"}
            />
          ))}
        </ScrollView>
      ) : (
        <View className="px-3.5 py-2.5">
          <Text className="text-xs text-foreground-tertiary">
            {props.error ?? emptyText(props.triggerKind, props.isLoading, m)}
          </Text>
        </View>
      )}
    </PopoverSurface>
  );
});
