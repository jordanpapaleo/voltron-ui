// The rendered/source pair (📄 / {}), modelled on Helm's note-header "Editor
// mode" join: two segments in a rounded tray, the current one a raised pill.
// Controlled: it shows `mode` and asks for the other one through onModeChange.
import { BracketsCurlyIcon, FileAltIcon } from "./icons";

/** Rendered: rich text editing (TipTap). Source: the raw markdown text. */
export type MarkdownMode = "rendered" | "source";

export interface MarkdownModeToggleProps {
  mode: MarkdownMode;
  onModeChange: (mode: MarkdownMode) => void;
  /** Accessible name of the group. */
  label?: string;
  className?: string;
}

export function MarkdownModeToggle({
  mode,
  onModeChange,
  label = "Editor mode",
  className = "",
}: MarkdownModeToggleProps) {
  const segments = [
    {
      mode: "rendered" as const,
      label: "Rich text",
      title: mode === "rendered" ? "Rich text" : "Switch to editor",
      Icon: FileAltIcon,
    },
    {
      mode: "source" as const,
      label: "Markdown",
      title: mode === "source" ? "Markdown" : "Switch to Markdown",
      Icon: BracketsCurlyIcon,
    },
  ];
  return (
    <fieldset className={`vt-md-mode ${className}`.trim()}>
      <legend className="sr-only">{label}</legend>
      {segments.map(({ mode: segment, label: name, title, Icon }) => (
        <button
          key={segment}
          type="button"
          aria-label={name}
          aria-pressed={mode === segment}
          title={title}
          data-selected={mode === segment ? "true" : "false"}
          className="vt-md-mode-button"
          onClick={() => {
            if (mode !== segment) onModeChange(segment);
          }}
        >
          <Icon />
        </button>
      ))}
    </fieldset>
  );
}
