import type { MenuAction } from "@react-native-menu/menu";
import type { MemoryEdit, MemoryEntry, MemoryKind } from "@t3tools/contracts";
import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, View, useWindowDimensions } from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import Animated, {
  Easing,
  ReduceMotion,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";

import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Menu } from "../../components/ui/Menu";
import { cn } from "../../lib/cn";
import { ListFilterMenu } from "../layout/workspace/ListFilterMenu";
import { choiceActions, ScopeIcon, type MemoryScopeChoice } from "./MemoryControls";
import { MemorySource } from "./MemorySource";
import { SWIPE_COMMIT_DISTANCE, scopeFor, swipeDecision } from "@t3tools/client-runtime/memory";

const SLIDE = {
  duration: 200,
  easing: Easing.out(Easing.cubic),
  reduceMotion: ReduceMotion.System,
};
// How far a note swipe gives while the suggestion has no destination; short of committing.
const BLOCKED_TRAVEL = SWIPE_COMMIT_DISTANCE * 0.75;

function armedHaptic() {
  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
}

/** What a swipe reveals behind the card on one side. */
function SwipeBackdrop(props: {
  readonly side: "left" | "right";
  readonly offset: SharedValue<number>;
  readonly armed: SharedValue<boolean>;
  readonly icon: AppSymbolName;
  readonly label: string;
  readonly tone: "primary" | "danger" | "blocked";
}) {
  const { offset, armed } = props;
  const direction = props.side === "left" ? 1 : -1;
  const surface = useAnimatedStyle(() => {
    const travel = offset.value * direction;
    return { opacity: travel <= 0 ? 0 : Math.min(1, 0.35 + travel / SWIPE_COMMIT_DISTANCE) };
  });
  const mark = useAnimatedStyle(() => ({
    transform: [{ scale: withTiming(armed.value ? 1.12 : 1, { ...SLIDE, duration: 120 }) }],
  }));
  const [background, tint, text] = {
    primary: ["bg-primary", "accent-primary-foreground", "text-primary-foreground"],
    danger: ["bg-danger", "accent-danger-foreground", "text-danger-foreground"],
    blocked: ["bg-subtle-strong", "accent-icon-muted", "text-foreground-muted"],
  }[props.tone] as [string, string, string];
  return (
    <Animated.View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
      className={cn(
        "absolute inset-0 justify-center rounded-2xl",
        props.side === "left" ? "items-start" : "items-end",
        background,
      )}
      style={surface}
    >
      <Animated.View
        className="items-center gap-1 px-1"
        style={[{ width: SWIPE_COMMIT_DISTANCE }, mark]}
      >
        <SymbolView name={props.icon} size={18} tintColorClassName={tint} type="monochrome" />
        <Text
          textRole="caption"
          maxFontSizeMultiplier={1.2}
          numberOfLines={2}
          className={cn("text-center font-t3-medium", text)}
        >
          {props.label}
        </Text>
      </Animated.View>
    </Animated.View>
  );
}

export function MemoryRow(props: {
  readonly entry: MemoryEntry;
  readonly scopes: readonly MemoryScopeChoice[];
  /** Shown when the list mixes statuses. */
  readonly status: string | null;
  readonly today: string;
  readonly canEdit: boolean;
  readonly disabled: boolean;
  readonly edit: (edit: MemoryEdit) => Promise<boolean>;
  readonly open: () => void;
}) {
  const { entry, scopes, disabled, edit } = props;
  const gt = useGT();
  const { width } = useWindowDimensions();
  const [picked, setPicked] = useState("");
  const suggested = scopes.find((item) => item.value === scopeFor(entry));
  const scope = suggested ?? scopes.find((item) => item.value === picked);
  const pending = entry.status === "pending";
  const active = entry.status === "active";
  const rule = entry.kind === "rule";
  const swipeable = pending && props.canEdit;
  const hasScope = scope !== undefined;

  const offset = useSharedValue(0);
  const armed = useSharedValue(false);

  const decide = (action: MemoryKind | "dismiss") => {
    if (disabled || !pending) return Promise.resolve(false);
    if (action === "dismiss") return edit({ type: "dismiss", id: entry.id });
    if (!scope) return Promise.resolve(false);
    return edit({ type: "accept", id: entry.id, kind: action, scope: scope.value });
  };
  const release = async (x: number, y: number) => {
    const action = swipeDecision(x, y);
    armed.set(false);
    if (!action || (action === "note" && !hasScope)) {
      offset.set(withTiming(0, SLIDE));
      return;
    }
    offset.set(withTiming(action === "note" ? width : -width, SLIDE));
    // A saved row leaves the list or remounts under its new status; a failed one slides back.
    if (!(await decide(action))) offset.set(withTiming(0, SLIDE));
  };
  const gesture = usePanGesture({
    enabled: swipeable && !disabled,
    activeOffsetX: [-14, 14],
    failOffsetY: [-10, 10],
    onUpdate: (event) => {
      const x = hasScope ? event.translationX : Math.min(event.translationX, BLOCKED_TRAVEL);
      offset.set(x);
      const next =
        Math.abs(x) >= SWIPE_COMMIT_DISTANCE && Math.abs(x) >= 2 * Math.abs(event.translationY);
      if (next === armed.value) return;
      armed.set(next);
      if (next) runOnJS(armedHaptic)();
    },
    onDeactivate: (event) => {
      runOnJS(release)(event.canceled ? 0 : event.translationX, event.translationY);
    },
  });
  const cardStyle = useAnimatedStyle(() => ({ transform: [{ translateX: offset.value }] }));

  const needsScope = gt("Choose a project first");
  const actions: MenuAction[] = [
    ...(pending
      ? [
          {
            id: "rule",
            title: gt("Always apply"),
            subtitle: hasScope ? gt("Agents get this rule on every turn") : needsScope,
            image: "pin",
            attributes: { disabled: disabled || !hasScope },
          },
          {
            id: "note",
            title: gt("Save note"),
            subtitle: hasScope ? gt("Agents find it when they search") : needsScope,
            image: "doc.text",
            attributes: { disabled: disabled || !hasScope },
          },
        ]
      : []),
    { id: "edit", title: gt("Edit"), image: "pencil", attributes: { disabled } },
    ...(pending
      ? [{ id: "dismiss", title: gt("Dismiss"), image: "xmark", attributes: { disabled } }]
      : entry.status === "dismissed"
        ? [
            {
              id: "reopen",
              title: gt("Reopen"),
              image: "arrow.uturn.backward",
              attributes: { disabled },
            },
          ]
        : [
            {
              id: "toggle",
              title: active ? gt("Retire") : gt("Restore"),
              image: active ? "archivebox" : "arrow.uturn.backward",
              attributes: { disabled },
            },
          ]),
  ];
  const act = (action: string) => {
    if (disabled) return;
    if (action === "edit") props.open();
    else if (action === "rule" || action === "note" || action === "dismiss") void decide(action);
    else if (action === "reopen") void edit({ type: "reopen", id: entry.id });
    else if (action === "toggle")
      void edit({ type: "update", id: entry.id, status: active ? "retired" : "active" });
  };
  const review = [entry.until, entry.revisit].filter(Boolean).join(" · ");

  return (
    <View className="overflow-hidden rounded-2xl">
      {swipeable ? (
        <>
          <SwipeBackdrop
            side="left"
            offset={offset}
            armed={armed}
            icon="doc.text"
            label={hasScope ? gt("Save note") : gt("Choose a project")}
            tone={hasScope ? "primary" : "blocked"}
          />
          <SwipeBackdrop
            side="right"
            offset={offset}
            armed={armed}
            icon="xmark"
            label={gt("Dismiss")}
            tone="danger"
          />
        </>
      ) : null}
      <GestureDetector gesture={gesture}>
        <Animated.View
          collapsable={false}
          className="rounded-2xl border border-border bg-card px-3.5 pt-1 pb-1.5"
          style={cardStyle}
        >
          <View className="min-h-11 flex-row items-center gap-2">
            {pending && !suggested && props.canEdit ? (
              <View className="min-w-0 flex-1 flex-row">
                <ListFilterMenu
                  label={scope?.label ?? gt("Choose a project")}
                  accessibilityLabel={scope?.label ?? gt("Choose a project")}
                  actions={choiceActions(scopes, picked)}
                  onSelect={(id) => {
                    const choice = scopes[Number(id)];
                    if (choice) setPicked(choice.value);
                  }}
                />
              </View>
            ) : (
              <>
                <ScopeIcon scope={suggested} size={18} />
                <Text
                  textRole="label"
                  numberOfLines={1}
                  className="min-w-0 flex-1 font-t3-medium text-foreground-muted"
                >
                  {suggested?.label ?? scopeFor(entry) ?? gt("No project")}
                </Text>
              </>
            )}
            <View className="flex-row items-center gap-1">
              <SymbolView
                name={rule ? "pin" : "doc.text"}
                size={12}
                tintColorClassName="accent-icon-muted"
                type="monochrome"
              />
              <Text textRole="caption" className="text-foreground-muted">
                {[rule ? gt("Rule") : gt("Note"), props.status].filter(Boolean).join(" · ")}
              </Text>
            </View>
            {props.canEdit ? (
              <Menu actions={actions} onPressAction={({ nativeEvent }) => act(nativeEvent.event)}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={gt("Actions")}
                  className="-mr-2.5 size-11 items-center justify-center active:opacity-60"
                >
                  <SymbolView name="ellipsis" size={17} tintColorClassName="accent-icon-muted" />
                </Pressable>
              </Menu>
            ) : null}
          </View>
          <View className="gap-1">
            <Text textRole="body">{entry.text}</Text>
            {entry.why ? (
              <Text textRole="footnote" className="text-foreground-muted">
                {entry.why}
              </Text>
            ) : null}
            {review ? (
              <View className="flex-row items-start gap-1.5 pt-0.5">
                <View className="pt-0.5">
                  <SymbolView
                    name="calendar.badge.clock"
                    size={13}
                    tintColorClassName="accent-warning-foreground"
                    type="monochrome"
                  />
                </View>
                <Text textRole="label" className="min-w-0 flex-1 text-warning-foreground">
                  {`${gt("Review")} · ${review}`}
                </Text>
              </View>
            ) : null}
          </View>
          <MemorySource entry={entry} today={props.today} />
        </Animated.View>
      </GestureDetector>
    </View>
  );
}
