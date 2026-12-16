// Changes: uncommitted changes per workspace folder, a diff for the selected
// file, files this chat edited marked, Commit & Push per folder, and a review
// by either model family. Ported from Forge's Changes tab.
import { useRef, useState } from "react";
import { ContextMenu } from "../chrome/ContextMenu";
import type { Runtime } from "../common/types";
import type { CodeBackend, CodeScope, ErrorReporter, FolderChangesView } from "./backend";
import { DiffView } from "./DiffView";
import { LETTER, logError, NO_PATHS, type SharedChanges, useFolderChanges } from "./shared";

/** The agents a review can run on. */
export type ReviewRuntime = Runtime;

export const reviewLabel = (runtime: ReviewRuntime) =>
  runtime === "codex" ? "Review with OpenAI…" : "Review with Claude…";

export interface ChangesViewProps {
  backend: CodeBackend;
  scope: CodeScope;
  /** Absolute paths the current chat created or edited ("this chat", "This chat only"). */
  touchedPaths?: ReadonlySet<string>;
  /** Changing it reloads the changes (unless they're the host's `changes`). */
  refreshKey?: unknown;
  /**
   * The host's change list, shared with its other views; the view then loads
   * none itself. After a commit it calls `onChanged` (which must make the host
   * reload them), else `changes.reload`.
   */
  changes?: SharedChanges;
  /** The workspace requires signed commits: unsigned repos can't commit. */
  requireSigned?: boolean;
  /** "Review changes" → a model family; the menu shows only when given. */
  onReview?: (folderId: string, runtime: ReviewRuntime) => void;
  /** A success to show the user (e.g. "Committed abc1234 (signed) and pushed"). */
  onInfo?: (message: string) => void;
  onError?: ErrorReporter;
  /** A commit changed the workspace (refresh the app's other views). */
  onChanged?: () => void;
}

function signingLabel(s: FolderChangesView["signing"]): string {
  if (!s.enabled) return "Unsigned";
  if (s.onePassword) return "Signed · 1Password";
  return s.format === "Ssh"
    ? "Signed · SSH"
    : s.format === "X509"
      ? "Signed · X.509"
      : "Signed · GPG";
}

function FolderSection({
  backend,
  folder,
  touched,
  chatOnly,
  selected,
  onSelect,
  requireSigned,
  onReview,
  onInfo,
  onError,
  onCommitted,
}: {
  backend: CodeBackend;
  folder: FolderChangesView;
  touched: ReadonlySet<string>;
  chatOnly: boolean;
  selected: string | null;
  onSelect: (key: string | null) => void;
  requireSigned: boolean;
  onReview?: ChangesViewProps["onReview"];
  onInfo?: (message: string) => void;
  onError: ErrorReporter;
  onCommitted: () => void;
}) {
  const [message, setMessage] = useState("");
  const [pushError, setPushError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { changes } = folder;
  const blockedBySigning = requireSigned && !folder.signing.enabled;
  const byChat = (rel: string) => touched.has(`${folder.path}/${rel}`);
  const files = changes.files.filter((f) => !chatOnly || byChat(f.path));
  const added = changes.files.reduce((n, f) => n + f.added, 0);
  const removed = changes.files.reduce((n, f) => n + f.removed, 0);

  async function commit() {
    setBusy(true);
    setPushError(null);
    try {
      // Exactly the files the user can see (the filter may hide some).
      const r = await backend.gitCommitPush(
        folder.folderId,
        files.map((f) => f.path),
        message,
      );
      const what = `Committed ${r.commit} (${r.signed ? "signed" : "unsigned"})`;
      if (r.pushError) onError(`${what}. Push failed: ${r.pushError}`);
      else onInfo?.(`${what}${r.pushed ? " and pushed" : ""}`);
      setPushError(r.pushError);
      setMessage("");
      onCommitted();
    } catch (e) {
      onError("Couldn't commit", e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-label={folder.name} className="border-b vt-border">
      <div className="flex items-center gap-2 px-3 py-2 text-[12px]">
        <span className="font-semibold">{folder.name}</span>
        {changes.branch && (
          <span className="rounded bg-base-200 px-1.5 py-0.5 font-mono text-[11px] vt-muted">
            {changes.branch}
          </span>
        )}
        {changes.isRepo && (
          <span
            className={`rounded px-1.5 py-0.5 text-[11px] ${folder.signing.enabled ? "bg-success/15 text-success" : "bg-base-200 vt-muted"}`}
          >
            {signingLabel(folder.signing)}
          </span>
        )}
        <span className="flex-1" />
        {changes.isRepo && onReview && (
          <ReviewMenu onReview={(runtime) => onReview(folder.folderId, runtime)} />
        )}
        {added > 0 && <span className="text-success">+{added}</span>}
        {removed > 0 && <span className="text-error">−{removed}</span>}
      </div>
      {!changes.isRepo ? (
        <p className="px-3 pb-3 text-[12px] vt-muted">Not a git repository</p>
      ) : changes.files.length === 0 ? (
        <p className="px-3 pb-3 text-[12px] vt-muted">No uncommitted changes</p>
      ) : (
        <>
          <ul className="flex flex-col">
            {files.map((f) => {
              const key = `${folder.folderId}:${f.path}`;
              return (
                <li key={f.path}>
                  <button
                    type="button"
                    aria-current={selected === key ? "true" : undefined}
                    onClick={() => onSelect(selected === key ? null : key)}
                    className={`flex w-full items-center gap-2 px-3 py-1 text-left text-[12px] hover:bg-base-200 ${selected === key ? "bg-primary/15" : ""}`}
                  >
                    <span className="w-3 font-mono font-semibold text-warning">
                      {LETTER[f.status]}
                    </span>
                    <span className="min-w-0 flex-1 truncate font-mono" title={f.path}>
                      {f.path}
                    </span>
                    {byChat(f.path) && (
                      <span className="rounded bg-primary/20 px-1 text-[10px] text-primary">
                        this chat
                      </span>
                    )}
                    {f.added > 0 && <span className="text-success">+{f.added}</span>}
                    {f.removed > 0 && <span className="text-error">−{f.removed}</span>}
                  </button>
                  {selected === key && (
                    <DiffView
                      backend={backend}
                      folderId={folder.folderId}
                      path={f.path}
                      onError={onError}
                    />
                  )}
                </li>
              );
            })}
          </ul>
          <div className="flex flex-col gap-2 p-3">
            <textarea
              aria-label={`Commit message for ${folder.name}`}
              rows={2}
              value={message}
              placeholder="Commit message"
              className="textarea textarea-sm w-full"
              onChange={(e) => setMessage(e.target.value)}
            />
            {blockedBySigning && (
              <p className="text-[12px] text-warning">
                Signing isn't set up for this repo, and this workspace requires signed commits. See
                Settings › Git.
              </p>
            )}
            <button
              type="button"
              aria-label={`Commit & Push ${folder.name}`}
              className="btn btn-primary btn-sm self-end"
              disabled={busy || !message.trim() || files.length === 0 || blockedBySigning}
              onClick={commit}
            >
              Commit & Push
            </button>
          </div>
        </>
      )}
      {changes.ahead > 0 && (
        <p className="px-3 pb-2 text-[12px] vt-muted">↑{changes.ahead} not pushed</p>
      )}
      {pushError && (
        <p role="alert" className="px-3 pb-3 text-[12px] text-error">
          Push failed: {pushError}
        </p>
      )}
    </section>
  );
}

/** Review this folder's branch with either model family. */
function ReviewMenu({ onReview }: { onReview: (runtime: ReviewRuntime) => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  return (
    <>
      <button
        ref={ref}
        type="button"
        aria-label="Review changes"
        aria-haspopup="menu"
        className="rounded px-1.5 py-0.5 text-[11px] hover:bg-base-200"
        onClick={() => {
          const r = ref.current?.getBoundingClientRect();
          setAt({ x: r?.left ?? 0, y: (r?.bottom ?? 0) + 4 });
        }}
      >
        Review
      </button>
      {at && (
        <ContextMenu
          x={at.x}
          y={at.y}
          onClose={() => setAt(null)}
          items={(["claude-code", "codex"] as const).map((r) => ({
            kind: "action" as const,
            label: reviewLabel(r),
            onClick: () => onReview(r),
          }))}
        />
      )}
    </>
  );
}

export function ChangesView({
  backend,
  scope,
  touchedPaths = NO_PATHS,
  refreshKey,
  requireSigned = false,
  onReview,
  onInfo,
  onError = logError,
  onChanged,
  changes,
}: ChangesViewProps) {
  const query = useFolderChanges(backend, scope.id, refreshKey, changes);
  const [chatOnly, setChatOnly] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const folders = query.data;
  if (!folders) return <div className="p-4 text-[12px] vt-muted">Loading changes…</div>;
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <label className="flex items-center gap-2 border-b vt-border px-3 py-2 text-[12px]">
        <input
          type="checkbox"
          className="checkbox checkbox-xs"
          checked={chatOnly}
          onChange={(e) => setChatOnly(e.target.checked)}
        />
        This chat only
      </label>
      {folders.map((f) => (
        <FolderSection
          key={f.folderId}
          backend={backend}
          folder={f}
          touched={touchedPaths}
          chatOnly={chatOnly}
          selected={selected}
          onSelect={setSelected}
          requireSigned={requireSigned}
          onReview={onReview}
          onInfo={onInfo}
          onError={onError}
          onCommitted={() => {
            // The host's list reloads through its refresh (`onChanged`); the
            // view's own list reloads here.
            if (!changes || !onChanged) query.reload();
            onChanged?.();
          }}
        />
      ))}
    </div>
  );
}
