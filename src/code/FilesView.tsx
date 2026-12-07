// Files: every workspace folder as one tree, loaded a level at a time, with
// A/M markers, "this chat" dots and a context menu that also copies paths.
// Clicking a file asks the app to open it (the Editor tool: one click
// previews, a double-click keeps it). Ported from Forge's Files tab.
import { type MouseEvent, useEffect, useMemo, useState } from "react";
import { AngleDownIcon } from "../chrome/icons";
import type {
  ChangeStatus,
  CodeBackend,
  CodeFolder,
  CodeScope,
  Entry,
  ErrorReporter,
} from "./backend";
import type { EditorFile } from "./FileEditor";
import { AngleRightIcon, FileAltIcon } from "./icons";
import { PathMenu, type PathMenuAt } from "./path-menu";
import {
  LETTER,
  logError,
  NO_PATHS,
  parentOf,
  type SharedChanges,
  useFolderChanges,
} from "./shared";

export interface FilesViewProps {
  backend: CodeBackend;
  scope: CodeScope;
  /** Absolute paths the current chat created or edited ("this chat"). */
  touchedPaths?: ReadonlySet<string>;
  /** Changing it re-lists open folders and reloads the change markers. */
  refreshKey?: unknown;
  /** The host's change list (for the markers); the view then loads none itself. */
  changes?: SharedChanges;
  onError?: ErrorReporter;
  /**
   * A file was clicked: open it (`pin` false: one click, a preview) or keep it
   * open (`pin` true: a double-click). The Files tool opens it in an Editor.
   */
  onOpenFile?: (file: EditorFile, options: { pin: boolean }) => void;
}

interface Selected {
  folderId: string;
  path: string;
}

interface TreeContext {
  backend: CodeBackend;
  onError: ErrorReporter;
  folder: CodeFolder;
  /** Changes when the workspace's files change; loaded folders re-list. */
  version: unknown;
  status: Map<string, ChangeStatus>;
  touched: ReadonlySet<string>;
  selected: Selected | null;
  onSelect: (s: Selected, pin: boolean) => void;
  onMenu: (e: MouseEvent, entry: Entry) => void;
}

function Node({
  entry,
  depth,
  ctx,
  inIgnored = false,
}: {
  entry: Entry;
  depth: number;
  ctx: TreeContext;
  /** Inside a git-ignored folder. */
  inIgnored?: boolean;
}) {
  const ignored = inIgnored || entry.ignored;
  const [open, setOpen] = useState(false);
  const [children, setChildren] = useState<Entry[] | null>(null);
  const status = ctx.status.get(entry.relPath);
  const touched = ctx.touched.has(`${ctx.folder.path}/${entry.relPath}`);
  const isSelected =
    ctx.selected?.folderId === ctx.folder.id && ctx.selected.path === entry.relPath;

  // Re-list an open folder when files change.
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-run on refresh only
  useEffect(() => {
    if (!entry.isDir || !open) return;
    ctx.backend
      .filesList(ctx.folder.id, entry.relPath)
      .then(setChildren)
      .catch(() => {});
  }, [ctx.version]);

  function toggle() {
    if (!entry.isDir) {
      ctx.onSelect({ folderId: ctx.folder.id, path: entry.relPath }, false);
      return;
    }
    if (!open && children === null) {
      ctx.backend
        .filesList(ctx.folder.id, entry.relPath)
        .then(setChildren)
        .catch((e) => ctx.onError("Couldn't list the folder", e));
    }
    setOpen(!open);
  }

  const Chevron = entry.isDir ? (open ? AngleDownIcon : AngleRightIcon) : FileAltIcon;
  return (
    <div>
      <button
        type="button"
        role="treeitem"
        aria-expanded={entry.isDir ? open : undefined}
        aria-selected={isSelected}
        onClick={toggle}
        onDoubleClick={() =>
          !entry.isDir && ctx.onSelect({ folderId: ctx.folder.id, path: entry.relPath }, true)
        }
        onContextMenu={(e) => ctx.onMenu(e, entry)}
        title={ignored ? "Ignored by git" : undefined}
        style={{ paddingLeft: 8 + depth * 14 }}
        className={`flex w-full items-center gap-1.5 py-0.5 pr-2 text-left text-[12px] hover:bg-base-200 ${isSelected ? "bg-primary/15" : ""} ${ignored ? "opacity-50" : ""}`}
      >
        <Chevron className="h-3.5 w-3.5 shrink-0 vt-muted" />
        <span className="min-w-0 flex-1 truncate">{entry.name}</span>
        {touched && (
          <span className="rounded bg-primary/20 px-1 text-[10px] text-primary">this chat</span>
        )}
        {status && <span className="font-mono font-semibold text-warning">{LETTER[status]}</span>}
      </button>
      {open && children && (
        // biome-ignore lint/a11y/useSemanticElements: a tree's nested items are a role=group, not a form fieldset
        <div role="group">
          {children.map((c) => (
            <Node key={c.relPath} entry={c} depth={depth + 1} ctx={ctx} inIgnored={ignored} />
          ))}
        </div>
      )}
    </div>
  );
}

function Root({ folder, ctx }: { folder: CodeFolder; ctx: Omit<TreeContext, "folder"> }) {
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const exists = folder.exists !== false;
  // biome-ignore lint/correctness/useExhaustiveDependencies: ctx.version re-lists on refresh
  useEffect(() => {
    if (!exists) return;
    let live = true;
    ctx.backend
      .filesList(folder.id, null)
      .then((e) => live && setEntries(e))
      .catch((e) => live && ctx.onError("Couldn't list the folder", e));
    return () => {
      live = false;
    };
  }, [folder.id, exists, ctx.version]);
  return (
    <div className="pb-2">
      <div className="flex items-baseline gap-2 px-2 py-1 text-[12px]">
        <span className="font-semibold">{folder.name}</span>
        <span className="truncate text-[11px] vt-muted">{parentOf(folder.path)}</span>
      </div>
      {!exists ? (
        <p className="px-3 text-[12px] text-warning">Folder missing</p>
      ) : (
        <div role="tree" aria-label={folder.name}>
          {(entries ?? []).map((e) => (
            <Node key={e.relPath} entry={e} depth={0} ctx={{ ...ctx, folder }} />
          ))}
        </div>
      )}
    </div>
  );
}

export function FilesView({
  backend,
  scope,
  touchedPaths = NO_PATHS,
  refreshKey,
  onError = logError,
  onOpenFile,
  changes: sharedChanges,
}: FilesViewProps) {
  const changes = useFolderChanges(backend, scope.id, refreshKey, sharedChanges).data;
  const [selected, setSelected] = useState<Selected | null>(null);
  const [menu, setMenu] = useState<PathMenuAt | null>(null);
  const statusByFolder = useMemo(
    () =>
      new Map(
        (changes ?? []).map((c) => [
          c.folderId,
          new Map(c.changes.files.map((f) => [f.path, f.status])),
        ]),
      ),
    [changes],
  );
  const openMenu = (e: MouseEvent, folder: CodeFolder, relPath: string) => {
    e.preventDefault();
    setMenu({ x: e.clientX, y: e.clientY, folder, relPath });
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto py-1">
        {scope.folders.map((folder) => (
          <Root
            key={folder.id}
            folder={folder}
            ctx={{
              backend,
              onError,
              version: refreshKey,
              status: statusByFolder.get(folder.id) ?? new Map(),
              touched: touchedPaths,
              selected,
              onSelect: (s, pin) => {
                setSelected(s);
                onOpenFile?.(s, { pin });
              },
              onMenu: (e, entry) => openMenu(e, folder, entry.relPath),
            }}
          />
        ))}
      </div>
      {menu && (
        <PathMenu at={menu} backend={backend} onError={onError} onClose={() => setMenu(null)} />
      )}
    </div>
  );
}
