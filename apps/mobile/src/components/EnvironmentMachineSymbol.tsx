import type { EnvironmentMachineKind } from "@t3tools/contracts";
import { msg, useMessages } from "gt-react-native";

import { SymbolView, type AppSymbolName } from "./ui/AppSymbol";

export const ENVIRONMENT_MACHINE_SYMBOLS = {
  server: "server.rack",
  cloud: "cloud",
  linux: "machine.linux",
  desktop: "desktopcomputer",
  laptop: "laptopcomputer",
  "mac-mini": "macmini",
  "mac-studio": "macstudio",
  agents: "machine.agents",
} as const satisfies Record<EnvironmentMachineKind, AppSymbolName>;

/** Native iOS menus draw only SF Symbols, so the custom-drawn kinds borrow the closest one. */
export const ENVIRONMENT_MACHINE_MENU_SYMBOLS = {
  ...ENVIRONMENT_MACHINE_SYMBOLS,
  linux: "terminal",
  agents: "brain",
} as const satisfies Record<EnvironmentMachineKind, AppSymbolName>;

export const ENVIRONMENT_MACHINE_KIND_LABELS: Record<EnvironmentMachineKind, string> = {
  server: msg("Server", { $context: "machine type" }),
  cloud: msg("Cloud VM"),
  linux: msg("Linux/WSL"),
  desktop: msg("Desktop", { $context: "machine type" }),
  laptop: msg("Laptop"),
  "mac-mini": msg("Mini PC"),
  "mac-studio": msg("Workstation"),
  agents: msg("AI agents"),
};

export function EnvironmentMachineSymbol(props: {
  readonly kind: EnvironmentMachineKind;
  readonly size: number;
  readonly tintColorClassName: string;
  readonly tintColor?: string;
  readonly accessibilityLabel?: string;
}) {
  const m = useMessages();
  return (
    <SymbolView
      accessibilityLabel={
        props.accessibilityLabel ?? m(ENVIRONMENT_MACHINE_KIND_LABELS[props.kind])
      }
      name={ENVIRONMENT_MACHINE_SYMBOLS[props.kind]}
      size={props.size}
      tintColorClassName={props.tintColorClassName}
      tintColor={props.tintColor}
      type="monochrome"
    />
  );
}
