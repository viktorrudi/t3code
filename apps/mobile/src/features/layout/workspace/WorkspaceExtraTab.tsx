import type { NavigationPageTab } from "./navigation-tab-order";
import { NativeStackScreenOptions } from "../../../native/StackHeader";
import { MemoryScreen } from "../../memory/MemoryScreen";
import { UsageRouteScreen } from "../../usage/UsageRouteScreen";

export function WorkspaceExtraTab(props: { readonly tab: NavigationPageTab }) {
  return (
    <>
      <NativeStackScreenOptions options={{ headerSearchBarOptions: undefined }} />
      {props.tab === "memory" ? <MemoryScreen /> : <UsageRouteScreen workspace />}
    </>
  );
}
