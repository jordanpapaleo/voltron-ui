import type { ReactNode } from "react";

/** The main landmark between the side panels. `overflow` picks its single scroll owner. */
export function Main({
  overflow = "hidden",
  className = "",
  children,
}: {
  overflow?: "hidden" | "auto";
  className?: string;
  children: ReactNode;
}) {
  const scroll = overflow === "auto" ? "overflow-y-auto" : "overflow-hidden";
  return <main className={`flex min-w-0 flex-1 flex-col ${scroll} ${className}`}>{children}</main>;
}
