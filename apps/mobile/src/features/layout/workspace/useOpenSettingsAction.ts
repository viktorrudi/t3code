import { useGT } from "gt-react-native";
import { Platform } from "react-native";

import type { AppBarAction } from "../../../components/ui/AppBar.types";
import { useSelectWorkspaceTab } from "./useSelectWorkspaceTab";
import { useSystemWorkspaceTabBar } from "./useSystemWorkspaceTabBar";

/** The header gear, or null where the navigation bar itself still lists Settings. */
export function useOpenSettingsAction(): AppBarAction | null {
  const gt = useGT();
  const selectTab = useSelectWorkspaceTab();
  const systemTabBar = useSystemWorkspaceTabBar();
  if (Platform.OS !== "ios" || systemTabBar) return null;
  return {
    icon: "gearshape",
    accessibilityLabel: gt("Open settings"),
    onPress: () => selectTab("settings"),
  };
}
