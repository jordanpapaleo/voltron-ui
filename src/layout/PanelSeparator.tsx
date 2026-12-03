import { type PanelResizeOptions, usePanelResize } from "./use-panel-resize";

/** The thin vertical divider between a side panel and the main area. */
export function PanelSeparator({
  label,
  className = "",
  ...options
}: PanelResizeOptions & { label: string; className?: string }) {
  const { separatorProps } = usePanelResize(options);
  return (
    // biome-ignore lint/a11y/useAriaPropsSupportedByRole: role="separator" arrives via separatorProps
    <div
      aria-label={label}
      className={`vt-separator w-1 shrink-0 cursor-col-resize touch-none ${className}`}
      {...separatorProps}
    />
  );
}
