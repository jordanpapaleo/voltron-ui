import type { ButtonHTMLAttributes, Ref } from "react";

export type IconButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  ref?: Ref<HTMLButtonElement>;
  /** Accessible name; also the tooltip unless `title` is given. */
  label: string;
  /** md = 30px (toolbar), sm = 24px (inline in rows and headings). */
  size?: "sm" | "md";
};

/** The square, borderless icon button used across toolbars, rails and nav. */
export function IconButton({
  label,
  size = "md",
  title,
  type = "button",
  className = "",
  ...rest
}: IconButtonProps) {
  return (
    <button
      type={type}
      aria-label={label}
      title={title ?? label}
      className={`vt-icon-button ${size === "sm" ? "vt-icon-button-sm" : ""} ${className}`}
      {...rest}
    />
  );
}
