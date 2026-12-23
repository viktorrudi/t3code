import type { ReactNode } from "react";
import { ScrollView } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

/** A Sheet's scrolling form; the sheet draws its bar above it. */
export function FormScrollView(props: { readonly children: ReactNode }) {
  const insets = useSafeAreaInsets();
  return (
    <ScrollView
      contentContainerClassName="gap-5 px-5 pt-3"
      contentContainerStyle={{ paddingBottom: insets.bottom + 20 }}
      keyboardDismissMode="interactive"
      keyboardShouldPersistTaps="handled"
    >
      {props.children}
    </ScrollView>
  );
}
