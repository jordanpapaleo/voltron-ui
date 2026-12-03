// The left nav frame: Header (brand and top actions), Body (the scrolling
// list), Section (titled group), Row (one entry) and Footer.
import type { ComponentPropsWithoutRef, ElementType, ReactNode } from "react";

interface Slot {
  className?: string;
  children: ReactNode;
}

export function Nav({ label, className = "", children }: Slot & { label: string }) {
  return (
    <nav aria-label={label} className={`flex h-full flex-col bg-base-200/40 ${className}`}>
      {children}
    </nav>
  );
}

function Header({ className = "", children }: Slot) {
  return <div className={`flex flex-col gap-0.5 p-2 ${className}`}>{children}</div>;
}

function Body({ className = "", children }: Slot) {
  return <div className={`min-h-0 flex-1 overflow-y-auto px-2 ${className}`}>{children}</div>;
}

/** The app's mark and name, first in `Nav.Header`. */
function Title({ icon, className = "", children }: Slot & { icon?: ReactNode }) {
  return (
    <div className={`flex items-center gap-2 px-2 py-2 font-semibold ${className}`}>
      {icon}
      {children}
    </div>
  );
}

function Footer({ className = "", children }: Slot) {
  return (
    <div className={`vt-border flex items-center justify-start gap-1 border-t p-2 ${className}`}>
      {children}
    </div>
  );
}

function Section({
  title,
  action,
  className = "",
  children,
}: Slot & { title: ReactNode; action?: ReactNode }) {
  return (
    <section className={className}>
      <div className="flex items-center justify-between px-2 pb-1 pt-2">
        <p className="text-[11px] font-semibold uppercase tracking-wide opacity-60">{title}</p>
        {action}
      </div>
      <div className="flex flex-col gap-0.5">{children}</div>
    </section>
  );
}

type RowProps<E extends ElementType> = {
  as?: E;
  icon?: ReactNode;
  trailing?: ReactNode;
  current?: boolean;
  className?: string;
  children: ReactNode;
} & Omit<ComponentPropsWithoutRef<E>, "as" | "children" | "className">;

function Row<E extends ElementType = "button">({
  as,
  icon,
  trailing,
  current,
  className = "",
  children,
  ...rest
}: RowProps<E>) {
  const Component: ElementType = as ?? "button";
  const buttonProps = Component === "button" ? { type: "button" } : {};
  return (
    <Component
      {...buttonProps}
      aria-current={current ? "page" : undefined}
      className={`vt-nav-row ${className}`}
      {...rest}
    >
      {icon}
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {trailing}
    </Component>
  );
}

Nav.Header = Header;
Nav.Title = Title;
Nav.Body = Body;
Nav.Footer = Footer;
Nav.Section = Section;
Nav.Row = Row;
