// Status shown the same way in every app: a dot whose color comes from one
// shared set of tones, optionally with a label as a toolbar pill.

/** The suite's status tones. Apps map their own states onto these. */
export const STATUS_TONES = ["ok", "warning", "error", "neutral", "busy"] as const;
export type StatusTone = (typeof STATUS_TONES)[number];

export function StatusDot({
  tone,
  label,
  className = "",
}: {
  tone: StatusTone;
  /** Names the dot for screen readers (and as a tooltip); otherwise it's decorative. */
  label?: string;
  className?: string;
}) {
  const cls = `vt-status-dot vt-status-${tone} ${className}`;
  return label ? (
    <span role="img" aria-label={label} title={label} className={cls} />
  ) : (
    <span aria-hidden="true" className={cls} />
  );
}

export interface StatusPillProps {
  tone: StatusTone;
  label: string;
  /** Accessible name when it differs from the label (e.g. the action a click takes). */
  ariaLabel?: string;
  title?: string;
  /** Makes the pill a button. */
  onClick?: () => void;
  disabled?: boolean;
  className?: string;
}

/** A toolbar status: dot + label. A button when clickable, plain text otherwise. */
export function StatusPill({
  tone,
  label,
  ariaLabel,
  title,
  onClick,
  disabled,
  className = "",
}: StatusPillProps) {
  const content = (
    <>
      <StatusDot tone={tone} />
      {label}
    </>
  );
  if (!onClick) {
    return (
      <span className={`vt-status-pill ${className}`} title={title}>
        {content}
      </span>
    );
  }
  return (
    <button
      type="button"
      className={`vt-status-pill ${className}`}
      aria-label={ariaLabel}
      title={title}
      disabled={disabled}
      onClick={onClick}
    >
      {content}
    </button>
  );
}
