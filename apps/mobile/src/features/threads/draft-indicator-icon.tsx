import { View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";

/** Marks a thread whose composer holds unsent text or attachments; the row's label says so. */
export function DraftIndicatorIcon() {
  return (
    <SymbolView
      name="square.and.pencil"
      size={12}
      tintColorClassName="accent-adaptive-amber-700-300"
      type="monochrome"
      weight="semibold"
    />
  );
}

/** Tints an unsent row over its opaque fill, which has to keep covering the swipe actions. */
export function DraftRowTint() {
  return (
    <View
      pointerEvents="none"
      className="absolute inset-0 bg-adaptive-amber-500-a10-400-a10 opacity-50"
    />
  );
}
