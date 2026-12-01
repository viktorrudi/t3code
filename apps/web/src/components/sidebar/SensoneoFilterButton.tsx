import { nextSensoneoFilter } from "@t3tools/client-runtime/sensoneo-filter";
import { useGT } from "gt-react";
import { CheckIcon, MinusIcon } from "lucide-react";

import sensoneoIcon from "../../assets/personal/sensoneo.png";
import { useUiStateStore } from "../../uiStateStore";
import { SidebarHeaderIconButton } from "./SidebarThreadHeader";

export function SensoneoFilterButton({ onChange }: { onChange: () => void }) {
  const gt = useGT();
  const mode = useUiStateStore((state) => state.sensoneoFilter);
  const setMode = useUiStateStore((state) => state.setSensoneoFilter);
  const label =
    mode === "all"
      ? gt("All projects. Show Sensoneo only")
      : mode === "only"
        ? gt("Sensoneo only. Exclude Sensoneo")
        : gt("Excluding Sensoneo. Show all projects");
  return (
    <SidebarHeaderIconButton
      label={label}
      onClick={() => {
        setMode(nextSensoneoFilter(mode));
        onChange();
      }}
    >
      <img
        src={sensoneoIcon}
        alt=""
        className={mode === "only" ? "size-4 rounded-sm" : "size-4 rounded-sm opacity-60 grayscale"}
      />
      {mode !== "all" ? (
        <span
          className="pointer-events-none absolute bottom-0.5 right-0.5 rounded-full bg-sidebar text-sidebar-foreground"
          aria-hidden
        >
          {mode === "only" ? (
            <CheckIcon className="size-2.5" />
          ) : (
            <MinusIcon className="size-2.5" />
          )}
        </span>
      ) : null}
    </SidebarHeaderIconButton>
  );
}
