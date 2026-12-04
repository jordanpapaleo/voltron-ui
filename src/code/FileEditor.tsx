// The Editor: one workspace file in a CodeMirror editor. ⌘S saves through the
// backend with a version check (a file changed on disk asks: overwrite or
// reload); a refresh reloads a file with no unsaved edits; binary, very large,
// non-UTF-8 and read-only-folder files open read-only. Its header's menu copies
// the file's paths. Unsaved edits are listed for the app (`unsavedFiles`).
import { type MouseEvent, useEffect, useId, useRef, useState } from "react";
import type { CodeBackend, CodeScope, ErrorReporter, Preview } from "./backend";
import { isFileChangedError } from "./backend";
import { CodeEditor } from "./CodeEditor";
import { PathMenu, type PathMenuAt } from "./path-menu";
import { logError } from "./shared";
import { setUnsavedFile } from "./unsaved";

/** A workspace file: its folder and its path in that folder. */
export interface EditorFile {
  folderId: string;
  /** Relative to the folder, `/`-separated. */
  path: string;
}

export interface FileEditorViewProps {
  backend: CodeBackend;
  scope: CodeScope;
  file: EditorFile;
  /** Changing it reloads the file, unless it has unsaved edits. */
  refreshKey?: unknown;
  onError?: ErrorReporter;
  /** The file was saved (Forge: refresh the workspace, so Changes and markers update). */
  onChanged?: () => void;
  /** Whether the file has unsaved edits. */
  onDirtyChange?: (dirty: boolean) => void;
}

function FileGone({ path, detail }: { path: string; detail?: string }) {
  return (
    <div className="p-3 text-[12px]">
      <p className="text-warning">Can't open {path}. It may have been moved or deleted.</p>
      {detail && <p className="mt-1 vt-muted">{detail}</p>}
    </div>
  );
}

/** Files over this many characters (about 1 MB) open read-only. */
export const EDIT_LIMIT_BYTES = 1024 * 1024;

/** Why a file can't be edited, or null when it can. */
function readOnlyReason(preview: Preview, folderReadOnly: boolean): string | null {
  if (folderReadOnly) return "Read-only: this folder is read-only in the workspace.";
  if (preview.truncated) return "Read-only: larger than 1 MB; showing the start.";
  if ((preview.text ?? "").length > EDIT_LIMIT_BYTES) return "Read-only: larger than 1 MB.";
  if (preview.lossy) return "Read-only: not UTF-8 text.";
  return null;
}

function EditorPane({
  backend,
  scopeId,
  file,
  folderReadOnly,
  refreshKey,
  onError,
  onDirty,
  onSaved,
  onMenu,
}: {
  backend: CodeBackend;
  scopeId: string;
  file: EditorFile;
  folderReadOnly: boolean;
  /** Changing it reloads the file, unless it has unsaved edits. */
  refreshKey: unknown;
  onError: ErrorReporter;
  onDirty: (dirty: boolean) => void;
  onSaved: () => void;
  onMenu: (e: MouseEvent) => void;
}) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [dirty, setDirty] = useState(false);
  /** Bumped when the text is replaced from disk (remounts the editor). */
  const [loads, setLoads] = useState(0);
  /** What's on disk (and its version), and what's in the editor. */
  const saved = useRef("");
  const version = useRef<string | null>(null);
  const current = useRef("");
  const saving = useRef(false);
  /** Saves started; a reload read before a save is stale once it lands. */
  const saves = useRef(0);
  const live = useRef(true);
  const reason = preview && !preview.binary ? readOnlyReason(preview, folderReadOnly) : null;
  const { folderId, path } = file;
  const [missing, setMissing] = useState<string | null>(null);

  const mark = (next: boolean) => {
    setDirty(next);
    onDirty(next);
  };
  /** Shows what's on disk, replacing the editor's text. */
  const show = (p: Preview) => {
    saved.current = current.current = p.text ?? "";
    version.current = p.version ?? null;
    setPreview(p);
    setLoads((n) => n + 1);
    mark(false);
  };
  const read = () => backend.filePreview(folderId, path);

  // biome-ignore lint/correctness/useExhaustiveDependencies: once per open file (keyed)
  useEffect(() => {
    live.current = true;
    read()
      .then((p) => live.current && show(p))
      .catch((e) => live.current && setMissing(e instanceof Error ? e.message : String(e)));
    return () => {
      live.current = false;
    };
  }, []);

  // A refresh (e.g. an agent edited files) reloads a file with no unsaved edits.
  const firstRefresh = useRef(true);
  // biome-ignore lint/correctness/useExhaustiveDependencies: on refresh only
  useEffect(() => {
    if (firstRefresh.current) {
      firstRefresh.current = false;
      return;
    }
    if (current.current !== saved.current || saving.current) return;
    const savesBefore = saves.current;
    read()
      .then((p) => {
        // Edits or saves since the reload started win (edits meet the version check on save).
        if (!live.current || saves.current !== savesBefore) return;
        if (current.current !== saved.current) return;
        if ((p.text ?? "") !== saved.current) show(p);
        else version.current = p.version ?? null;
      })
      .catch(() => {});
  }, [refreshKey]);

  async function write(text: string, expected: string | null) {
    version.current = await backend.fileWrite(scopeId, folderId, path, text, expected);
    saved.current = text;
    if (!live.current) return;
    mark(current.current !== text);
    onSaved();
  }

  /** The file changed on disk: overwrite it, or reload theirs, or keep editing. */
  async function resolveConflict(text: string) {
    if (
      await backend.confirm(
        `${path} changed on disk since you opened it. Overwrite it with your version?`,
      )
    )
      return write(text, null);
    if (await backend.confirm(`Reload ${path} from disk? Your unsaved changes will be lost.`)) {
      const p = await read();
      if (live.current) show(p);
    }
  }

  async function save() {
    if (!preview || preview.binary || reason || saving.current) return;
    if (current.current === saved.current) return;
    const text = current.current;
    saving.current = true;
    saves.current += 1;
    try {
      await write(text, version.current).catch((e) => {
        if (!isFileChangedError(e)) throw e;
        return resolveConflict(text);
      });
    } catch (e) {
      onError("Couldn't save the file", e);
    } finally {
      saving.current = false;
    }
  }

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: ⌘S anywhere in the pane saves
    <div
      className="flex min-h-0 flex-1 flex-col"
      onKeyDown={(e) => {
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
          e.preventDefault();
          void save();
        }
      }}
    >
      {/* biome-ignore lint/a11y/noStaticElementInteractions: right-click copies the file's paths (also in the tree's menu) */}
      <header
        className="flex shrink-0 items-center gap-2 bg-base-100 px-3 py-1 text-[11px] vt-muted"
        onContextMenu={onMenu}
      >
        <h3 className="min-w-0 truncate font-mono font-normal">{path}</h3>
        {dirty && (
          <span
            role="img"
            aria-label="Unsaved changes"
            title="Unsaved changes (⌘S to save)"
            className="h-2 w-2 shrink-0 rounded-full bg-primary"
          />
        )}
        <span className="flex-1" />
        {reason && <span className="shrink-0 text-warning">{reason}</span>}
        {dirty && (
          <button
            type="button"
            className="shrink-0 text-primary hover:underline"
            onClick={() => void save()}
          >
            Save
          </button>
        )}
      </header>
      {missing !== null ? (
        <FileGone path={path} detail={missing} />
      ) : !preview ? (
        <p className="p-3 text-[12px] vt-muted">Loading…</p>
      ) : preview.binary ? (
        <p className="p-3 text-[12px] vt-muted">Binary file</p>
      ) : (
        <div className="min-h-0 flex-1">
          <CodeEditor
            key={loads}
            initial={preview.text ?? ""}
            path={path}
            readOnly={reason !== null}
            onChange={(text) => {
              current.current = text;
              const next = text !== saved.current;
              if (next !== dirty) mark(next);
            }}
          />
        </div>
      )}
    </div>
  );
}

export function FileEditorView({
  backend,
  scope,
  file,
  refreshKey,
  onError = logError,
  onChanged,
  onDirtyChange,
}: FileEditorViewProps) {
  const folder = scope.folders.find((f) => f.id === file.folderId);
  const [menu, setMenu] = useState<PathMenuAt | null>(null);
  const [dirty, setDirty] = useState(false);
  const dirtyChanged = useRef(onDirtyChange);
  dirtyChanged.current = onDirtyChange;
  const key = useId();
  useEffect(() => {
    dirtyChanged.current?.(dirty);
    setUnsavedFile(
      key,
      dirty ? { scopeId: scope.id, folderId: file.folderId, path: file.path } : null,
    );
  }, [dirty, key, scope.id, file.folderId, file.path]);
  // Closed or gone: nothing unsaved here any more.
  useEffect(
    () => () => {
      setUnsavedFile(key, null);
      // The tab may stay (e.g. no workspace now): its edits are gone with this view.
      dirtyChanged.current?.(false);
    },
    [key],
  );

  if (!folder || folder.exists === false)
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <FileGone path={file.path} detail="Its folder isn't in this workspace any more." />
      </div>
    );
  return (
    <>
      <EditorPane
        key={`${file.folderId}:${file.path}`}
        backend={backend}
        scopeId={scope.id}
        file={file}
        folderReadOnly={folder.readOnly === true}
        refreshKey={refreshKey}
        onError={onError}
        onDirty={setDirty}
        onSaved={() => onChanged?.()}
        onMenu={(e: MouseEvent) => {
          e.preventDefault();
          setMenu({ x: e.clientX, y: e.clientY, folder, relPath: file.path });
        }}
      />
      {menu && (
        <PathMenu at={menu} backend={backend} onError={onError} onClose={() => setMenu(null)} />
      )}
    </>
  );
}
