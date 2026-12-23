import type { ReactNode } from "react";
import { View } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";

function FormScroll(props: { readonly children: ReactNode }) {
  const insets = useSafeAreaInsets();
  return (
    <KeyboardAwareScrollView
      bottomOffset={20}
      // React Native never scrolls back above offset 0, where an automatic header inset sits, so a
      // focused field would stay under the title. Padding keeps the top of the form at 0.
      contentInsetAdjustmentBehavior="never"
      contentContainerStyle={{ paddingTop: insets.top, paddingBottom: insets.bottom + 20 }}
      scrollIndicatorInsets={{ top: insets.top }}
      keyboardDismissMode="interactive"
      // A form sheet delivers each touch twice; with "handled" the second one takes the tap from
      // the button and only closes the keyboard.
      keyboardShouldPersistTaps="always"
    >
      <View className="gap-5 px-5 pt-3">{props.children}</View>
    </KeyboardAwareScrollView>
  );
}

/** A Sheet's scrolling form: clear of the title bar and the keyboard. */
export function FormScrollView(props: { readonly children: ReactNode }) {
  return (
    // Measures the sheet's own bar; the app's provider only knows the window.
    <SafeAreaProvider>
      <FormScroll>{props.children}</FormScroll>
    </SafeAreaProvider>
  );
}
