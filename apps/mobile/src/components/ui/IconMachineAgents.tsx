import type { IconProps } from "@tabler/icons-react-native";
import { forwardRef } from "react";
import { Path, Rect, Svg } from "react-native-svg";

/** Matches the web client's `agents` machine icon. */
export const IconMachineAgents = forwardRef<Svg, IconProps>(function IconMachineAgents(
  { color = "currentColor", size = 24, strokeWidth = 2, title: _title, ...props },
  ref,
) {
  return (
    <Svg
      ref={ref}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      {...props}
    >
      <Path d="M12 6V2.5" />
      <Rect width={16} height={11} x={4} y={6} rx={2.5} />
      <Path d="M9 10.5v2M15 10.5v2M2 21h20" />
    </Svg>
  );
});
