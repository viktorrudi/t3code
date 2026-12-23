import { useGT } from "gt-react-native";
import { Pressable, View } from "react-native";
import Animated, { FadeIn, ReduceMotion } from "react-native-reanimated";

import { AppText as Text } from "../../components/ui/AppText";
import { GlassSurface } from "../../components/ui/GlassSurface";
import type { ComposerPillTrigger } from "./composerTriggerPills";

const ENTERING = FadeIn.duration(160).reduceMotion(ReduceMotion.System);

/** Shortcuts floating over the expanded composer: its typed menus, and compacting the thread. */
export function ComposerPillRow(props: {
  readonly disabled: boolean;
  readonly activeTrigger: string | null;
  readonly onTrigger: (character: ComposerPillTrigger) => void;
  /** Absent where the thread has nothing to compact or its provider can't. */
  readonly onCompact?: () => void;
}) {
  const gt = useGT();
  const triggers = [
    {
      character: "@",
      label: gt("Model", { $context: "composer shortcut" }),
      name: gt("Mention a model"),
    },
    {
      character: "#",
      label: gt("Env", { $context: "composer shortcut, short for environment" }),
      name: gt("Mention an environment"),
    },
    {
      character: "$",
      label: gt("Skill", { $context: "composer shortcut" }),
      name: gt("Mention a skill"),
    },
  ] as const;
  return (
    <Animated.View
      entering={ENTERING}
      pointerEvents="box-none"
      className="flex-row flex-wrap justify-end gap-1.5 pb-2"
    >
      {triggers.map((trigger) => (
        <Pill
          key={trigger.character}
          mark={trigger.character}
          label={trigger.label}
          accessibilityLabel={trigger.name}
          selected={props.activeTrigger === trigger.character}
          disabled={props.disabled}
          onPress={() => props.onTrigger(trigger.character)}
        />
      ))}
      {props.onCompact ? (
        <Pill
          label={gt("Compact", { $context: "verb, shorten the thread's context" })}
          accessibilityLabel={gt("Compact this thread's context now")}
          disabled={props.disabled}
          onPress={props.onCompact}
        />
      ) : null}
    </Animated.View>
  );
}

function Pill(props: {
  readonly mark?: string;
  readonly label: string;
  readonly accessibilityLabel: string;
  readonly selected?: boolean;
  readonly disabled: boolean;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel}
      accessibilityState={{ disabled: props.disabled, selected: props.selected }}
      className={props.disabled ? "opacity-45" : "active:opacity-60"}
      disabled={props.disabled}
      hitSlop={{ top: 6, bottom: 4, left: 2, right: 2 }}
      onPress={props.onPress}
    >
      <GlassSurface style={{ borderRadius: 16 }}>
        <View className="min-h-8 flex-row items-center gap-1 px-3">
          {props.mark ? (
            <Text
              className={
                props.selected
                  ? "text-xs font-t3-bold text-foreground"
                  : "text-xs font-t3-bold text-foreground-tertiary"
              }
            >
              {props.mark}
            </Text>
          ) : null}
          <Text className="text-xs font-t3-medium text-foreground">{props.label}</Text>
        </View>
      </GlassSurface>
    </Pressable>
  );
}
