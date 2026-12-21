import { Tooltip } from "@mantine/core";
import type { ReactNode } from "react";

type HoverTipProps = {
  label: string;
  children: ReactNode;
  disabled?: boolean;
  touch?: boolean;
  multiline?: boolean;
};

export const HoverTip = ({
  label,
  children,
  disabled,
  touch = true,
  multiline = false,
}: HoverTipProps) => {
  return (
    <Tooltip
      position="bottom"
      withinPortal
      events={{ hover: true, focus: false, touch }}
      label={label}
      disabled={disabled}
      multiline={multiline}
      width={multiline ? 300 : undefined}
      style={multiline ? { overflowWrap: "anywhere" } : undefined}
    >
      {children}
    </Tooltip>
  );
};
