// What the Files, Changes and PR tools need from a code engine (git, gh, the
// file system). An app implements it with its own commands (Forge: Tauri
// commands); tests use a fake. Types are copied from Forge's Rust bindings.

/** One folder of the current workspace. */
export interface CodeFolder {
  /** The engine's id for the folder (every backend call takes it). */
  id: string;
  path: string;
  /** Shown as the folder's name (Forge: the path's last part). */
  name: string;
  /** False when the folder is gone from disk; default true. */
  exists?: boolean;
  /** Files here open read-only in the editor (Forge: a read-only workspace folder). */
  readOnly?: boolean;
}

/** The current workspace: what the code tools show. */
export interface CodeScope {
  id: string;
  folders: CodeFolder[];
}

export type ErrorReporter = (message: string, error?: unknown) => void;

export interface Entry {
  name: string;
  /** Relative to the folder root, `/`-separated. */
  relPath: string;
  isDir: boolean;
  /** Matched by a `.gitignore` (the UI dims it). */
  ignored: boolean;
}

export interface Preview {
  text: string | null;
  binary: boolean;
  /** Only the start of the file is in `text` (it opens read-only). */
  truncated: boolean;
  /** The file isn't valid UTF-8, so `text` is lossy (it opens read-only). */
  lossy?: boolean;
  /**
   * The engine's version of the file as read (e.g. a content hash), passed
   * back to `fileWrite` so a save can't silently overwrite newer changes.
   */
  version?: string | null;
}

/**
 * `fileWrite` rejects with this when the file on disk no longer matches
 * `expectedVersion` (someone else, e.g. an agent, changed it).
 */
export class FileChangedError extends Error {
  constructor(message = "The file changed on disk since it was opened.") {
    super(message);
    this.name = "FileChangedError";
  }
}

/** True for a FileChangedError (also from another copy of this library). */
export function isFileChangedError(e: unknown): boolean {
  return e instanceof Error && e.name === "FileChangedError";
}

export type ChangeStatus = "Added" | "Modified" | "Deleted" | "Renamed" | "Untracked";

export interface FileChange {
  /** Relative to the folder. */
  path: string;
  status: ChangeStatus;
  oldPath: string | null;
  added: number;
  removed: number;
  binary: boolean;
}

export interface FolderChanges {
  isRepo: boolean;
  branch: string | null;
  ahead: number;
  files: FileChange[];
}

export type SigningFormat = "Gpg" | "Ssh" | "X509";

/** How this repo's commits get signed (git signs, never the app). */
export interface SigningInfo {
  /** `commit.gpgsign` */
  enabled: boolean;
  format: SigningFormat;
  /** The signing program, when configured (e.g. 1Password's op-ssh-sign). */
  program: string | null;
  /** `user.signingkey` is set (the key itself is never read). */
  keyConfigured: boolean;
  onePassword: boolean;
}

/** One folder's git changes, labelled for the Changes tool. */
export interface FolderChangesView {
  folderId: string;
  name: string;
  path: string;
  changes: FolderChanges;
  signing: SigningInfo;
}

export type LineKind = "Add" | "Del" | "Ctx";

export interface DiffLine {
  kind: LineKind;
  oldNo: number | null;
  newNo: number | null;
  text: string;
}

export interface Hunk {
  header: string;
  lines: DiffLine[];
}

export interface FileDiff {
  hunks: Hunk[];
  truncated: boolean;
  binary: boolean;
}

export interface CommitResult {
  commit: string;
  pushed: boolean;
  pushError: string | null;
  /** The commit carries a signature (GitHub does the verifying). */
  signed: boolean;
}

export interface BranchInfo {
  /** Null when HEAD is detached. */
  branch: string | null;
  /** The remote's default branch (e.g. "main"), when known. */
  base: string | null;
  ahead: number;
  hasUpstream: boolean;
}

export interface GhStatus {
  installed: boolean;
  host: string | null;
  loggedIn: boolean;
  /** `owner/name` */
  repo: string | null;
  /** Why there's no GitHub info ("No remote", "Not a GitHub remote (…)"). */
  reason: string | null;
  /** github.com, *.ghe.com, or a host `gh` already knows; otherwise "sign in anyway". */
  knownHost: boolean;
}

export type PrState = "Open" | "Draft" | "Merged" | "Closed";

export interface PrSummary {
  number: number;
  title: string;
  url: string;
  state: PrState;
  updatedAt: string;
}

export interface Check {
  name: string;
  /** pass | fail | pending | skipping | cancel */
  bucket: string;
  link: string;
  durationSecs: number | null;
}

export interface Review {
  author: string;
  state: string;
}

export interface PullRequest {
  number: number;
  title: string;
  url: string;
  state: PrState;
  head: string;
  base: string;
  author: string;
  additions: number;
  deletions: number;
  changedFiles: number;
  reviewDecision: string | null;
  updatedAt: string;
  checks: Check[];
  reviews: Review[];
}

export interface ReviewComment {
  id: number;
  author: string;
  path: string;
  line: number | null;
  body: string;
  url: string;
}

/** A terminal session the engine started (e.g. `gh auth login`). */
export interface TerminalSession {
  id: string;
  title: string;
}

export interface CodeBackend {
  /** A folder's entries; `dir` null for its root. */
  filesList(folderId: string, dir: string | null): Promise<Entry[]>;
  filePreview(folderId: string, path: string): Promise<Preview>;
  /**
   * Saves a file of the workspace `scopeId` (Files' editor, ⌘S). The engine
   * must refuse paths outside that workspace's folder (`..`, symlinks). With
   * an `expectedVersion` (from `filePreview`), it rejects with a
   * `FileChangedError` when the file changed since; null overwrites. Resolves
   * with the saved file's new version (null if the engine has none).
   */
  fileWrite(
    scopeId: string,
    folderId: string,
    path: string,
    contents: string,
    expectedVersion: string | null,
  ): Promise<string | null>;
  fileOpenInVscode(folderId: string, path: string): Promise<void>;
  /** Shows an absolute path in the OS file manager. */
  revealItemInDir(path: string): Promise<void>;
  /** Uncommitted changes for every folder of a workspace. */
  gitChanges(scopeId: string): Promise<FolderChangesView[]>;
  gitFileDiff(folderId: string, path: string): Promise<FileDiff>;
  gitCommitPush(folderId: string, paths: string[], message: string): Promise<CommitResult>;
  gitPush(folderId: string): Promise<boolean>;
  gitBranchInfo(folderId: string): Promise<BranchInfo>;
  /** Commit subjects on this branch since `base`, newest first. */
  gitCommitsSince(folderId: string, base: string): Promise<string[]>;
  ghStatus(folderId: string): Promise<GhStatus>;
  /** Starts `gh auth login` for a host in a terminal session of the workspace. */
  ghSignIn(scopeId: string, host: string): Promise<TerminalSession>;
  ghPr(folderId: string): Promise<PullRequest | null>;
  ghRecentPrs(folderId: string): Promise<PrSummary[]>;
  ghReviewComments(folderId: string, prUrl: string): Promise<ReviewComment[]>;
  /** Opens a PR for the folder's branch; `chatId` links it to that chat. */
  ghCreatePr(
    folderId: string,
    title: string,
    body: string,
    draft: boolean,
    base: string | null,
    chatId: string | null,
  ): Promise<PullRequest | null>;
  openUrl(url: string): Promise<void>;
  /**
   * A URL the webview can load for a file on disk (Forge: Tauri's
   * `convertFileSrc`, with the folder in the asset scope). Used for images in
   * markdown files; without it, images that point at files don't load.
   */
  fileAssetUrl?(absolutePath: string): string;
  /** Asks the user to confirm (e.g. discarding unsaved edits); true to go ahead. */
  confirm(message: string): Promise<boolean>;
  /** Terminal sessions ending (the PR tool re-checks after a sign-in session ends). */
  onTerminalExit?(listener: (id: string) => void): () => void;
}

export type TodoKind = "task" | "finding";
export type TodoStatus = "open" | "resolved" | "dismissed";

/** One To do item: a task only the user can do or decide, or a review finding. */
export interface Todo {
  id: string;
  /** The workspace (scope) it belongs to. */
  workspaceId: string;
  /** The chat that raised it, if any (gone when that chat is deleted). */
  chatId: string | null;
  kind: TodoKind;
  title: string;
  detail: string;
  file: string | null;
  line: number | null;
  severity: string | null;
  status: TodoStatus;
  /** Why it was resolved or dismissed. */
  note: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface NewTodo {
  kind: TodoKind;
  title: string;
  detail: string;
  file: string | null;
  line: number | null;
  severity: string | null;
}

/**
 * What the To do tool needs: a workspace's list of items (Forge: its To do
 * commands, which its agents' tool server also writes to). Separate from
 * `CodeBackend`, so an app can offer Files/Changes/PR without a To do list.
 */
export interface TodoBackend {
  /** A workspace's items; closed ones only with `includeClosed`. */
  todosList(scopeId: string, includeClosed: boolean): Promise<Todo[]>;
  todoAdd(scopeId: string, item: NewTodo): Promise<Todo>;
  todoSetStatus(id: string, status: TodoStatus, note: string | null): Promise<Todo>;
}
