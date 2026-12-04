// The Files, Editor, Changes, PR and To do tools for a Dock. Each shows the current
// workspace (`scope`); with none it says to pick one. The view is keyed by the
// workspace, so switching never shows the previous workspace's data.
import { type ReactNode, useSyncExternalStore } from "react";
import { Dock } from "../dock/Dock";
import type { DockTab } from "../dock/model";
import type { ToolContext, ToolDefinition } from "../tools/tool";
import type { CodeBackend, CodeScope, ErrorReporter, TodoBackend } from "./backend";
import { ChangesView, type ChangesViewProps } from "./ChangesView";
import { DEFAULT_EDITOR_TOOL, editorTabData, openInEditor } from "./editor-placement";
import { FileEditorView, type FileEditorViewProps } from "./FileEditor";
import { FilesView, type FilesViewProps } from "./FilesView";
import { PrView, type PrViewProps } from "./PrView";
import { TodoView, type TodoViewProps } from "./TodoView";
import { discardMessage } from "./unsaved";

interface CodeToolOptions<B = CodeBackend> {
  backend: B;
  /** The current workspace; null shows "Pick a workspace to use <label>." */
  scope: CodeScope | null;
  /** Something failed; show it to the user. Default console.error. */
  onError?: ErrorReporter;
  label?: string;
  /** Tool id (defaults: "files", "changes", "pr", "todo"). */
  id?: string;
}

export type FilesToolOptions = CodeToolOptions &
  Omit<FilesViewProps, "backend" | "scope" | "onOpenFile"> & {
    /** The Editor tool files open in (default "editor"). */
    editorToolId?: string;
  };

export type EditorToolOptions = CodeToolOptions &
  Omit<FileEditorViewProps, "backend" | "scope" | "file">;

export type ChangesToolOptions = CodeToolOptions &
  Omit<ChangesViewProps, "backend" | "scope"> & {
    /** The tab's badge (Forge: "+N" changed files). */
    badge?: ReactNode;
  };

export type PrToolOptions = CodeToolOptions & Omit<PrViewProps, "backend" | "scope">;

export type TodoToolOptions = CodeToolOptions<TodoBackend> &
  Omit<TodoViewProps, "backend" | "scope"> & {
    /** Open items, for the tab's badge and its name ("To do, 2 open"); 0 shows none. */
    openCount?: number;
  };

function NoWorkspace({ label }: { label: string }) {
  return (
    <div className="flex flex-1 items-center justify-center p-6 text-sm vt-muted">
      Pick a workspace to use {label}.
    </div>
  );
}

function codeTool<O extends CodeToolOptions<unknown>>(
  defaults: { id: string; label: string },
  options: O,
  view: (scope: CodeScope, options: O, tab: DockTab, context: ToolContext) => ReactNode,
  tab: {
    badge?: ReactNode | ((tab: DockTab) => ReactNode);
    name?: (label: string) => string | undefined;
  } = {},
): ToolDefinition {
  const { id = defaults.id, label = defaults.label, scope } = options;
  return {
    id,
    label,
    render: (dockTab, context) => (
      <Dock.Tab
        title={label}
        badge={typeof tab.badge === "function" ? tab.badge(dockTab) : tab.badge}
        label={tab.name?.(label)}
      >
        {scope ? view(scope, options, dockTab, context) : <NoWorkspace label={label} />}
      </Dock.Tab>
    ),
  };
}

// Editor tabs with unsaved edits (tab id → the file's path): the tab shows a
// dot, closing it asks first, and a one-click open never replaces it.
const unsaved = new Map<string, string>();
const unsavedListeners = new Set<() => void>();
function setUnsaved(tabId: string, path: string | null) {
  if ((unsaved.get(tabId) ?? null) === path) return;
  if (path) unsaved.set(tabId, path);
  else unsaved.delete(tabId);
  for (const l of unsavedListeners) l();
}
const subscribeUnsaved = (listener: () => void) => {
  unsavedListeners.add(listener);
  return () => {
    unsavedListeners.delete(listener);
  };
};

function UnsavedDot({ tabId }: { tabId: string }) {
  const path = useSyncExternalStore(subscribeUnsaved, () => unsaved.get(tabId) ?? null);
  return path ? (
    <span
      role="img"
      aria-label="Unsaved changes"
      title={`Unsaved changes to ${path}`}
      className="inline-block h-1.5 w-1.5 rounded-full bg-primary align-middle"
    />
  ) : null;
}

/**
 * Files: every workspace folder as a tree, with change markers and copy-path
 * menus. Clicking a file opens it in the Editor tool (see `openInEditor`): one
 * click previews it, a double-click keeps it; the first opens an Editor beside
 * the tree. Closing Files leaves open files open.
 */
export function filesTool(options: FilesToolOptions): ToolDefinition {
  return codeTool(
    { id: "files", label: "Files" },
    options,
    (scope, { id, label, editorToolId = DEFAULT_EDITOR_TOOL, ...rest }, tab, context) => (
      <FilesView
        key={scope.id}
        {...rest}
        scope={scope}
        onOpenFile={(file, { pin }) =>
          openInEditor(context.dock, scope.id, file, {
            pin,
            fromTabId: tab.id,
            editorToolId,
            isDirty: (tabId) => unsaved.has(tabId),
          })
        }
      />
    ),
  );
}

const basename = (path: string) => path.split("/").pop() || path;

/**
 * Editor: one workspace file per tab, in a CodeMirror editor (⌘S saves).
 * Several tabs; a preview tab (italic) is kept by editing it or double-clicking
 * it. A tab with unsaved edits shows a dot, and closing it asks first. Tabs
 * reopen after a restart (the file is saved in the tab's data).
 */
export function editorTool(options: EditorToolOptions): ToolDefinition {
  const { id = DEFAULT_EDITOR_TOOL, label = "Editor", scope } = options;
  const { id: _id, label: _label, onDirtyChange, ...rest } = options;
  return {
    id,
    label,
    multiple: true,
    render: (tab, context) => {
      const file = editorTabData(tab.data);
      const title = file ? basename(file.path) : label;
      const keep = () => file?.preview && context.setData({ ...file, preview: false });
      let body: ReactNode;
      if (!scope) body = <NoWorkspace label={label} />;
      else if (!file)
        body = (
          <div className="flex flex-1 items-center justify-center p-6 text-sm vt-muted">
            Open a file from Files.
          </div>
        );
      else if (file.scopeId !== scope.id)
        body = (
          <p className="p-3 text-[12px] text-warning">{file.path} belongs to another workspace.</p>
        );
      else
        body = (
          <FileEditorView
            key={`${scope.id}:${file.folderId}:${file.path}`}
            {...rest}
            scope={scope}
            file={file}
            markdownMode={file.markdownMode}
            onMarkdownModeChange={(markdownMode) => context.setData({ ...file, markdownMode })}
            onDirtyChange={(dirty) => {
              setUnsaved(tab.id, dirty ? file.path : null);
              // Editing keeps a preview tab.
              if (dirty) keep();
              onDirtyChange?.(dirty);
            }}
          />
        );
      return (
        <Dock.Tab
          title={title}
          preview={file?.preview}
          onDoubleClick={keep}
          badge={<UnsavedDot tabId={tab.id} />}
        >
          {body}
        </Dock.Tab>
      );
    },
    confirmClose: (tab) => {
      const path = unsaved.get(tab.id);
      return path ? options.backend.confirm(discardMessage([path])) : true;
    },
    // A window of several unsaved files asks once.
    confirmCloseTabs: (tabs) => {
      const paths = tabs.flatMap((t) => unsaved.get(t.id) ?? []);
      return paths.length > 0 ? options.backend.confirm(discardMessage(paths)) : true;
    },
    onClose: (tab) => setUnsaved(tab.id, null),
  };
}

/** Changes: uncommitted changes per folder, diffs, Commit & Push, review. */
export function changesTool(options: ChangesToolOptions): ToolDefinition {
  return codeTool(
    { id: "changes", label: "Changes" },
    options,
    (scope, { id, label, badge, ...rest }) => (
      <ChangesView key={scope.id} {...rest} scope={scope} />
    ),
    { badge: options.badge },
  );
}

/** PR: the pull request for each folder's branch, through the user's `gh`. */
export function prTool(options: PrToolOptions): ToolDefinition {
  return codeTool({ id: "pr", label: "PR" }, options, (scope, { id, label, ...rest }) => (
    <PrView key={scope.id} {...rest} scope={scope} />
  ));
}

/** To do: what AI needs from the user — tasks and review findings — per workspace. */
export function todoTool(options: TodoToolOptions): ToolDefinition {
  const open = options.openCount ?? 0;
  return codeTool(
    { id: "todo", label: "To do" },
    options,
    (scope, { id, label, openCount, ...rest }) => (
      <TodoView key={scope.id} {...rest} scope={scope} />
    ),
    open > 0 ? { badge: open, name: (label) => `${label}, ${open} open` } : {},
  );
}
