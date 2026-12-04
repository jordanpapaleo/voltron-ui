import { IconButton } from "../chrome/IconButton";
import { ArrowLeftIcon, ArrowRightIcon } from "../chrome/icons";
import { type HistoryStore, useHistory } from "./history";

export interface HistoryButtonsProps {
  history: HistoryStore<unknown>;
  /** Icon size in px. Default 24. */
  iconSize?: number;
}

/** Toolbar ← → buttons for a history store, disabled when there's nowhere to go. */
export function HistoryButtons({ history, iconSize = 24 }: HistoryButtonsProps) {
  const canBack = useHistory(history, (s) => s.canBack);
  const canForward = useHistory(history, (s) => s.canForward);
  return (
    <>
      <IconButton label="Back" title="Back (⌘[)" disabled={!canBack} onClick={() => history.back()}>
        <ArrowLeftIcon size={iconSize} />
      </IconButton>
      <IconButton
        label="Forward"
        title="Forward (⌘])"
        disabled={!canForward}
        onClick={() => history.forward()}
      >
        <ArrowRightIcon size={iconSize} />
      </IconButton>
    </>
  );
}
