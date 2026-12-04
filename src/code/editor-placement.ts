// Where a file clicked in Files opens: in an Editor tab of the same Dock.
// - Already open: its tab is focused (a double-click also keeps it).
// - One click: the target Editor window's preview tab shows it (replacing the
//   file there), or a new preview tab opens. A double-click opens a kept tab.
// - Target: the most recently used window with an Editor tab; with none, a new
//   Editor window split to the right of the tree.
import type { DockStore } from "../dock/dock-store";
import { type DockTab, findTab, groupIds } from "../dock/model";
import type { EditorFile } from "./FileEditor";

/** What an Editor tab saves (with the dock, so it reopens after a restart). */
export interface EditorTabData extends EditorFile {
  /** The workspace the file belongs to. */
  scopeId: string;
  /** A preview tab: the next one-click open replaces it; editing keeps it. */
  preview?: boolean;
  /** A markdown file's view in this tab (rendered by default). */
  markdownMode?: "rendered" | "source";
}

export const DEFAULT_EDITOR_TOOL = "editor";

/** The file an Editor tab shows, or null (e.g. a new Editor from "+"). */
export function editorTabData(data: unknown): EditorTabData | null {
  if (typeof data !== "object" || data === null) return null;
  const d = data as Partial<EditorTabData>;
  return typeof d.scopeId === "string" &&
    typeof d.folderId === "string" &&
    typeof d.path === "string"
    ? {
        scopeId: d.scopeId,
        folderId: d.folderId,
        path: d.path,
        preview: d.preview === true,
        ...(d.markdownMode === "rendered" || d.markdownMode === "source"
          ? { markdownMode: d.markdownMode }
          : {}),
      }
    : null;
}

export interface OpenInEditorOptions {
  /** A double-click: keep the tab (no preview). */
  pin?: boolean;
  /** The tab asking (the tree): a first Editor opens split to its right. */
  fromTabId?: string;
  editorToolId?: string;
  /** Tabs with unsaved edits are never replaced. */
  isDirty?: (tabId: string) => boolean;
}

/** Opens (or focuses) `file` of workspace `scopeId` in an Editor tab; returns its tab id. */
export function openInEditor(
  dock: DockStore,
  scopeId: string,
  file: EditorFile,
  {
    pin = false,
    fromTabId,
    editorToolId = DEFAULT_EDITOR_TOOL,
    isDirty = () => false,
  }: OpenInEditorOptions = {},
): string {
  const state = dock.getState();
  const isEditor = (t: DockTab) => t.tool === editorToolId;
  const shows = (t: DockTab) => {
    const d = isEditor(t) ? editorTabData(t.data) : null;
    return d?.scopeId === scopeId && d.folderId === file.folderId && d.path === file.path;
  };
  const data: EditorTabData = { scopeId, ...file, preview: !pin };

  const open = findTab(state, shows);
  if (open) {
    dock.activateTab(open.tab.id);
    const current = editorTabData(open.tab.data);
    if (pin && current?.preview) dock.setTabData(open.tab.id, { ...current, preview: false });
    return open.tab.id;
  }

  const hasEditor = (groupId: string) => state.groups[groupId]?.tabs.some(isEditor) ?? false;
  const target = dock.recentGroups().find(hasEditor) ?? groupIds(state).find(hasEditor);
  if (!target) {
    const treeGroup = fromTabId ? findTab(state, (t) => t.id === fromTabId)?.groupId : undefined;
    const id = dock.openTool({ id: editorToolId, multiple: true }, { data, groupId: treeGroup });
    if (treeGroup && fromTabId) {
      dock.splitTab(id, "right");
      // The tree stays the shown tab of its window; the new Editor is active.
      dock.activateTab(fromTabId);
      dock.activateTab(id);
    }
    return id;
  }

  // One click reuses the window's preview tab (or an empty Editor tab).
  const reusable = pin
    ? undefined
    : state.groups[target].tabs.find((t) => {
        if (!isEditor(t) || isDirty(t.id)) return false;
        const d = editorTabData(t.data);
        return d === null || d.preview === true;
      });
  if (reusable) {
    dock.setTabData(reusable.id, data);
    dock.activateTab(reusable.id);
    return reusable.id;
  }
  return dock.openTool({ id: editorToolId, multiple: true }, { data, groupId: target });
}
