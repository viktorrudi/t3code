import Constants from "expo-constants";
import { useGT } from "gt-react-native";
import { Image, Pressable, View } from "react-native";
import { SymbolView } from "../../components/ui/AppSymbol";
import { useSensoneoFilter } from "./home-list-options";

export function SensoneoFilterButton() {
  const gt = useGT();
  const personalFork = Constants.expoConfig?.extra?.iosFork === true;
  const { mode, cycle } = useSensoneoFilter();
  const label =
    mode === "all"
      ? gt("All projects. Show Sensoneo only")
      : mode === "only"
        ? gt("Sensoneo only. Exclude Sensoneo")
        : gt("Excluding Sensoneo. Show all projects");
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={cycle}
      hitSlop={personalFork ? 6 : undefined}
      className={
        personalFork ? "size-8 items-center justify-center" : "size-11 items-center justify-center"
      }
    >
      <Image
        source={require("../../../assets/personal/sensoneo.png")}
        className={mode === "only" ? "size-5 rounded" : "size-5 rounded opacity-50"}
      />
      {mode !== "all" ? (
        <View
          className={
            personalFork
              ? "absolute bottom-0.5 right-0.5 rounded-full bg-background"
              : "absolute bottom-2 right-2 rounded-full bg-background"
          }
        >
          <SymbolView
            name={mode === "only" ? "checkmark" : "minus"}
            size={10}
            tintColorClassName="accent-foreground"
          />
        </View>
      ) : null}
    </Pressable>
  );
}
