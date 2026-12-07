// Files with unsaved edits in any Files editor, so an app can ask before
// something would drop them (leaving a workspace, closing the window).
import type { UnsavedFilter } from "./shared";

export interface UnsavedFile {
  scopeId: string;
  folderId: string;
  /** Relative to its folder. */
  path: string;
}

const files = new Map<string, UnsavedFile>();

/** An editor (by its own key) has unsaved edits to `file`, or none (null). */
export function setUnsavedFile(key: string, file: UnsavedFile | null) {
  if (file) files.set(key, file);
  else files.delete(key);
}

/** Every file with unsaved edits, or a scope's (workspace's) only, or its folders'. */
export function unsavedFiles(scopeId?: string, filter: UnsavedFilter = {}): UnsavedFile[] {
  const { folderIds } = filter;
  return [...files.values()].filter(
    (f) =>
      (scopeId === undefined || f.scopeId === scopeId) &&
      (folderIds === undefined || folderIds.includes(f.folderId)),
  );
}

/** "Discard unsaved changes to …?" for one or more files. */
export function discardMessage(paths: string[]): string {
  return paths.length === 1
    ? `Discard unsaved changes to ${paths[0]}?`
    : `Discard unsaved changes to ${paths.length} files (${paths.join(", ")})?`;
}

/**
 * True when nothing (in `scopeId` and `filter`'s folders, if given) is
 * unsaved, or the user agrees to discard it; asks with the app's `confirm`.
 */
export async function confirmDiscardUnsaved(
  confirm: (message: string) => Promise<boolean>,
  scopeId?: string,
  filter?: UnsavedFilter,
): Promise<boolean> {
  const unsaved = unsavedFiles(scopeId, filter);
  if (unsaved.length === 0) return true;
  return confirm(discardMessage(unsaved.map((f) => f.path)));
}
