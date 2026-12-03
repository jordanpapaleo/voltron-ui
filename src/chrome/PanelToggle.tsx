import type { Side } from "../layout/bounds";
import { IconButton } from "./IconButton";
import { PanelIcon } from "./icons";

export interface PanelToggleProps {
  side: Side;
  open: boolean;
  onToggle: () => void;
  /** Id of the panel it shows and hides. */
  controls?: string;
  /** Default `Toggle <side> panel`. */
  label?: string;
  className?: string;
}

/** Toolbar button that shows or hides a side panel. */
export function PanelToggle({
  side,
  open,
  onToggle,
  controls,
  label,
  className,
}: PanelToggleProps) {
  return (
    <IconButton
      label={label ?? `Toggle ${side} panel`}
      aria-pressed={open}
      aria-controls={controls}
      onClick={onToggle}
      className={className}
    >
      <PanelIcon side={side} />
    </IconButton>
  );
}
