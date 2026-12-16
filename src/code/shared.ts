import type { ErrorReporter } from "../common/types";
import type { ChangeStatus, CodeBackend, FolderChangesView } from "./backend";
import { useScopedLoad } from "./use-scoped-load";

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
  // Drops trailing slashes: "/a/b/" -> "/a/b"; "/a/b" is left as is.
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

/**
 * The host's change list for the scope, which it loads (once per refresh) and
 * shares with Files, Changes and its own badge. Neither view then scans git.
 */
export interface SharedChanges {
  /** Null until the first load arrives. */
  data: FolderChangesView[] | null;
  /** Loads it again (after a commit, when there is no `onChanged`). */
  reload: () => void;
}

const NO_LOAD = () => Promise.resolve(null);

/**
 * The scope's changes: the host's `shared` ones, or the view's own load
 * (reloaded when `refreshKey` changes).
 */
export function useFolderChanges(
  backend: CodeBackend,
  scopeId: string,
  refreshKey: unknown,
  shared: SharedChanges | undefined,
): SharedChanges {
  // Always called (hook order); with the host's list it loads nothing.
  const own = useScopedLoad<FolderChangesView[] | null>(
    scopeId,
    shared ? "changes:shared" : "changes",
    shared ? NO_LOAD : () => backend.gitChanges(scopeId),
    { refreshKey: shared ? undefined : refreshKey },
  );
  return shared ?? own;
}

/** Narrows `unsavedFiles` to some folders (e.g. ones about to be removed). */
export interface UnsavedFilter {
  folderIds?: readonly string[];
}
