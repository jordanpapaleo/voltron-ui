import type { ChangeStatus, ErrorReporter } from "./backend";

/** A change's one-letter marker. */
export const LETTER: Record<ChangeStatus, string> = {
  Added: "A",
  Untracked: "A",
  Modified: "M",
  Deleted: "D",
  Renamed: "R",
};

export const logError: ErrorReporter = (message, error) => console.error(message, error);

export const NO_PATHS: ReadonlySet<string> = new Set();

/** The folder holding a path ("/a/b/c" → "/a/b"). */
export function parentOf(path: string): string {
  const trimmed = path.replace(/\/+$/, "");
  return trimmed.slice(0, Math.max(0, trimmed.lastIndexOf("/")));
}

/** Compact age label: "now", "5m", "2h", "3d". */
export function relativeTime(iso: string, now: Date = new Date()): string {
  const seconds = Math.max(0, (now.getTime() - new Date(iso).getTime()) / 1000);
  if (seconds < 60) return "now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}
