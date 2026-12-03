import { IconButton } from "./IconButton";
import { SettingsIcon } from "./icons";

/** The Settings button for nav footers and rails: same icon, size and name in every app. */
export function SettingsButton({ onClick, title }: { onClick: () => void; title?: string }) {
  return (
    <IconButton label="Settings" title={title} onClick={onClick}>
      <SettingsIcon />
    </IconButton>
  );
}
