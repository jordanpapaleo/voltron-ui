// PR: the pull request for each workspace folder's current branch — checks,
// reviews, review comments → agent, push, and creating a PR — on github.com or
// GitHub Enterprise, through the user's `gh`. Ported from Forge's PR tab.
import { useEffect, useState } from "react";
import type {
  BranchInfo,
  CodeBackend,
  CodeScope,
  ErrorReporter,
  GhStatus,
  PrState,
  PrSummary,
  PullRequest,
  ReviewComment,
  TerminalSession,
} from "./backend";
import { SyncIcon } from "./icons";
import { logError, relativeTime } from "./shared";
import { useScopedLoad } from "./use-scoped-load";

/** GitHub is reloaded at most this often on refreshes. */
export const GITHUB_REFRESH_MS = 60_000;

export interface PrViewProps {
  backend: CodeBackend;
  scope: CodeScope;
  /** The current chat: PRs created here link to it, and "agent" buttons send to it. */
  chatId?: string | null;
  /** Names the app in the sign-in card ("<app> uses the GitHub CLI's login"). */
  appName?: string;
  /** Changing it reloads GitHub, at most once a minute. */
  refreshKey?: unknown;
  onError?: ErrorReporter;
  /** A success to show the user (e.g. "Opened pull request #142"). */
  onInfo?: (message: string) => void;
  /** Sends text to the chat's agent; the "agent" buttons show only when given. */
  sendToAgent?: (chatId: string, text: string) => Promise<void>;
  /** Shows a terminal session (the `gh auth login` sign-in) in a Terminal tab. */
  openTerminal?: (session: TerminalSession) => void;
  /** A PR was created for (and linked to) this chat. */
  onPrLinked?: (chatId: string, pr: PullRequest) => void;
  /** A folder's PR loaded (e.g. keep the linked chat's PR badge in step). */
  onPrLoaded?: (pr: PullRequest) => void;
  /** The chat a PR came from, for "from chat “…”". */
  chatForPr?: (prNumber: number) => { id: string; title: string } | undefined;
  onOpenChat?: (chatId: string) => void;
  /** A review comment's path was clicked (Forge: open the Changes tool). */
  onOpenChanges?: () => void;
  /** GitHub state changed (signed in); `force` skips throttles in the app's own views. */
  onChanged?: (options?: { force?: boolean }) => void;
}

interface FolderGitHub {
  status: GhStatus;
  branch: BranchInfo;
  pr: PullRequest | null;
  /** Why the PR couldn't be read (SSO, rate limit, network…). */
  prError: string | null;
  recent: PrSummary[];
  comments: ReviewComment[];
}

async function loadFolder(backend: CodeBackend, folderId: string): Promise<FolderGitHub> {
  const [status, branch] = await Promise.all([
    backend.ghStatus(folderId),
    backend.gitBranchInfo(folderId),
  ]);
  if (!status.installed || !status.loggedIn || status.reason) {
    return { status, branch, pr: null, prError: null, recent: [], comments: [] };
  }
  const [prResult, recent] = await Promise.all([
    backend.ghPr(folderId).then(
      (pr) => ({ pr, prError: null }),
      (e: unknown) => ({ pr: null, prError: e instanceof Error ? e.message : String(e) }),
    ),
    backend.ghRecentPrs(folderId).catch(() => [] as PrSummary[]),
  ]);
  const { pr, prError } = prResult;
  const comments = pr
    ? await backend.ghReviewComments(folderId, pr.url).catch(() => [] as ReviewComment[])
    : [];
  return { status, branch, pr, prError, recent, comments };
}

const PILL: Record<PrState, string> = {
  Open: "bg-success/20 text-success",
  Draft: "bg-base-300 vt-muted",
  Merged: "bg-primary/20 text-primary",
  Closed: "bg-error/20 text-error",
};

const REVIEW: Record<string, string> = {
  APPROVED: "Approved",
  CHANGES_REQUESTED: "Changes requested",
  REVIEW_REQUIRED: "Review required",
};

/** What the cards below need from the view. */
interface Actions {
  backend: CodeBackend;
  onError: ErrorReporter;
  onInfo?: (message: string) => void;
  open: (url: string) => void;
  /** Null when the app can't send to an agent (the buttons hide). */
  toAgent: ((text: string) => void) | null;
}

function PrCard({
  pr,
  folderId,
  ahead,
  actions,
  fromChat,
  onOpenChat,
  onChanged,
}: {
  pr: PullRequest;
  folderId: string;
  ahead: number;
  actions: Actions;
  fromChat?: { id: string; title: string };
  onOpenChat?: (chatId: string) => void;
  onChanged: () => void;
}) {
  const { backend, onError, onInfo, open, toAgent } = actions;
  const passed = pr.checks.filter((c) => c.bucket === "pass").length;
  const failing = pr.checks.filter((c) => c.bucket === "fail");
  return (
    <section
      aria-label={`Pull request #${pr.number}`}
      className="flex flex-col gap-3 rounded-lg border vt-border p-3 text-[12px]"
    >
      <div className="flex items-center gap-2">
        <span className={`rounded-full px-2 py-0.5 font-semibold ${PILL[pr.state]}`}>
          {pr.state}
        </span>
        <span className="font-mono vt-muted">#{pr.number}</span>
        <span className="vt-muted">updated {relativeTime(pr.updatedAt)}</span>
      </div>
      <button
        type="button"
        className="text-left text-[14px] font-semibold hover:underline"
        onClick={() => open(pr.url)}
      >
        {pr.title}
      </button>
      <div className="flex flex-wrap gap-x-3 vt-muted">
        <span>{pr.author}</span>
        <span>{pr.changedFiles} files</span>
        <span className="text-success">+{pr.additions}</span>
        <span className="text-error">−{pr.deletions}</span>
        {fromChat && (
          <button
            type="button"
            className="text-primary hover:underline"
            onClick={() => onOpenChat?.(fromChat.id)}
          >
            from chat “{fromChat.title}”
          </button>
        )}
      </div>
      {pr.checks.length > 0 && (
        <div>
          <div className="mb-1 font-medium">
            Checks · <span>{`${passed} of ${pr.checks.length} passed`}</span>
          </div>
          <ul className="flex flex-col gap-0.5">
            {pr.checks.map((c) => (
              <li key={c.name} className="flex items-center gap-2">
                <span
                  aria-label={c.bucket}
                  role="img"
                  className={`h-2 w-2 rounded-full ${c.bucket === "pass" ? "bg-success" : c.bucket === "fail" ? "bg-error" : "bg-warning"}`}
                />
                <span className="flex-1 truncate">{c.name}</span>
                {c.durationSecs !== null && (
                  <span className="vt-muted">{Math.round(c.durationSecs)}s</span>
                )}
                {c.link && (
                  <button
                    type="button"
                    aria-label={`Logs for ${c.name}`}
                    className="text-primary hover:underline"
                    onClick={() => open(c.link)}
                  >
                    Logs
                  </button>
                )}
              </li>
            ))}
          </ul>
          {failing.length > 0 && toAgent && (
            <button
              type="button"
              className="btn btn-xs mt-2"
              onClick={() =>
                toAgent(
                  `These checks are failing on PR #${pr.number}. Find out why and fix them:\n\n${failing
                    .map((c) => `- ${c.name}: ${c.link}`)
                    .join("\n")}`,
                )
              }
            >
              Ask agent to fix checks
            </button>
          )}
        </div>
      )}
      {pr.reviewDecision && (
        <div>
          <span className="font-medium">Reviews · </span>
          <span>{REVIEW[pr.reviewDecision] ?? pr.reviewDecision}</span>
        </div>
      )}
      {pr.state === "Merged" && <p className="vt-muted">Merged — you can delete the branch.</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-xs" onClick={() => open(pr.url)}>
          Open on GitHub ↗
        </button>
        {ahead > 0 && pr.state !== "Merged" && (
          <button
            type="button"
            className="btn btn-xs btn-primary"
            onClick={() =>
              backend
                .gitPush(folderId)
                .then(() => {
                  onInfo?.(`Pushed ${ahead} commits`);
                  onChanged();
                })
                .catch((e) => onError("Couldn't push", e))
            }
          >
            Push {ahead} commits
          </button>
        )}
        <button
          type="button"
          className="btn btn-xs"
          onClick={() =>
            navigator.clipboard.writeText(pr.url).catch((e) => onError("Couldn't copy", e))
          }
        >
          Copy link
        </button>
      </div>
    </section>
  );
}

function Comments({
  comments,
  actions,
  onOpenChanges,
}: {
  comments: ReviewComment[];
  actions: Actions;
  onOpenChanges?: () => void;
}) {
  const { open, toAgent } = actions;
  if (comments.length === 0) return null;
  return (
    <section aria-label="Review comments" className="flex flex-col gap-2 text-[12px]">
      <h3 className="font-semibold">Review comments</h3>
      {comments.map((c) => (
        <div key={c.id} className="rounded-lg border vt-border p-2">
          <div className="mb-1 flex items-center gap-2 vt-muted">
            <span className="font-medium text-base-content">{c.author}</span>
            <button
              type="button"
              className="font-mono hover:underline"
              onClick={() => onOpenChanges?.()}
            >
              {c.path}
              {c.line !== null ? `:${c.line}` : ""}
            </button>
          </div>
          <p className="whitespace-pre-wrap">{c.body}</p>
          <div className="mt-2 flex gap-2">
            {toAgent && (
              <button
                type="button"
                className="btn btn-xs btn-primary"
                onClick={() =>
                  toAgent(
                    `Address this review comment from ${c.author} on ${c.path}${c.line !== null ? `:${c.line}` : ""}:\n\n${c.body}`,
                  )
                }
              >
                Send to agent
              </button>
            )}
            <button type="button" className="btn btn-xs" onClick={() => open(c.url)}>
              Reply
            </button>
          </div>
        </div>
      ))}
    </section>
  );
}

function CreatePr({
  folderId,
  base,
  chatId,
  actions,
  onPrLinked,
  onCreated,
}: {
  folderId: string;
  base: string | null;
  chatId: string | null;
  actions: Actions;
  onPrLinked?: (chatId: string, pr: PullRequest) => void;
  onCreated: () => void;
}) {
  const { backend, onError, onInfo, toAgent } = actions;
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: once per folder and base
  useEffect(() => {
    if (!base) return;
    backend
      .gitCommitsSince(folderId, base)
      .then((subjects) => {
        if (subjects.length === 0) return;
        setTitle((t) => t || subjects[0]);
        setBody((b) => b || subjects.map((s) => `- ${s}`).join("\n"));
      })
      .catch(() => {});
  }, [folderId, base]);

  async function create(draft: boolean) {
    setBusy(true);
    try {
      const pr = await backend.ghCreatePr(folderId, title, body, draft, base, chatId);
      onInfo?.(`Opened pull request #${pr?.number ?? ""}`);
      // The engine linked the PR to the chat; let the app show it too.
      if (pr && chatId) onPrLinked?.(chatId, pr);
      onCreated();
    } catch (e) {
      onError("Couldn't create the pull request", e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="flex flex-col gap-2 rounded-lg border border-dashed border-base-300 p-3 text-[12px]">
      <p className="font-semibold">No pull request for this branch</p>
      <p className="vt-muted">
        Write the title and description, or let the agent write them and open it.
      </p>
      <label className="flex flex-col gap-1">
        <span>Title</span>
        <input
          className="input input-sm w-full"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
      </label>
      <label className="flex flex-col gap-1">
        <span>Description</span>
        <textarea
          className="textarea textarea-sm w-full"
          rows={4}
          value={body}
          onChange={(e) => setBody(e.target.value)}
        />
      </label>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="btn btn-xs btn-primary"
          disabled={busy || !title.trim()}
          onClick={() => create(false)}
        >
          Create pull request
        </button>
        <button
          type="button"
          className="btn btn-xs"
          disabled={busy || !title.trim()}
          onClick={() => create(true)}
        >
          Create as draft
        </button>
        {toAgent && (
          <button
            type="button"
            className="btn btn-xs btn-ghost"
            onClick={() =>
              toAgent(
                `Open a pull request for this branch${base ? ` into ${base}` : ""} with \`gh pr create\`. Write a clear title and a description of what changed and why, based on the commits and this chat.`,
              )
            }
          >
            Ask agent to write it
          </button>
        )}
      </div>
    </section>
  );
}

export function PrView({
  backend,
  scope,
  chatId = null,
  appName,
  refreshKey,
  onError = logError,
  onInfo,
  sendToAgent,
  openTerminal,
  onPrLinked,
  onPrLoaded,
  chatForPr,
  onOpenChat,
  onOpenChanges,
  onChanged,
}: PrViewProps) {
  const [folderId, setFolderId] = useState(scope.folders[0]?.id ?? "");
  const q = useScopedLoad(scope.id, `pr:${folderId}`, () => loadFolder(backend, folderId), {
    refreshKey,
    minRefreshMs: GITHUB_REFRESH_MS,
  });
  const d = q.data;
  const [signInSession, setSignInSession] = useState<string | null>(null);

  // When the sign-in terminal finishes, check again (here and in the app).
  useEffect(
    () =>
      backend.onTerminalExit?.((id) => {
        if (id !== signInSession) return;
        setSignInSession(null);
        q.reload();
        onChanged?.({ force: true });
      }),
    [backend, signInSession, q.reload, onChanged],
  );

  // Let the app keep the linked chat's PR badge in step with the PR's real state.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once per loaded PR
  useEffect(() => {
    if (d?.pr) onPrLoaded?.(d.pr);
  }, [d?.pr]);

  async function signIn(host: string) {
    try {
      const s = await backend.ghSignIn(scope.id, host);
      setSignInSession(s.id);
      openTerminal?.(s);
    } catch (e) {
      onError("Couldn't start sign-in", e);
    }
  }

  const actions: Actions = {
    backend,
    onError,
    onInfo,
    open: (url) => {
      backend.openUrl(url).catch((e) => onError("Couldn't open the link", e));
    },
    toAgent: sendToAgent
      ? (text) => {
          if (!chatId) {
            onError("Open a chat to send this to the agent.");
            return;
          }
          sendToAgent(chatId, text).catch((e) => onError("Couldn't send to the agent", e));
        }
      : null,
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3">
      <div className="flex items-center gap-2">
        <div className="join">
          {scope.folders.map((f) => (
            <button
              key={f.id}
              type="button"
              aria-pressed={f.id === folderId}
              className={`btn join-item btn-xs ${f.id === folderId ? "btn-active" : ""}`}
              onClick={() => setFolderId(f.id)}
            >
              {f.name}
            </button>
          ))}
        </div>
        <span className="flex-1" />
        <button
          type="button"
          className="vt-icon-button h-6 w-6"
          aria-label="Refresh"
          onClick={q.reload}
        >
          <SyncIcon className="h-4 w-4" />
        </button>
      </div>
      {!d && q.error ? (
        <div role="alert" className="flex flex-col gap-2 text-[12px]">
          <p className="text-error">
            {q.error instanceof Error ? q.error.message : String(q.error)}
          </p>
          <button type="button" className="btn btn-xs self-start" onClick={q.reload}>
            Retry
          </button>
        </div>
      ) : !d ? (
        <p className="text-[12px] vt-muted">Loading…</p>
      ) : !d.status.installed ? (
        <p className="text-[12px] vt-muted">
          Install the GitHub CLI (<code>gh</code>) to see pull requests here.
        </p>
      ) : d.status.reason ? (
        <div className="flex flex-col gap-2 text-[12px]">
          <p className="vt-muted">{d.status.reason}</p>
          {!d.status.knownHost && d.status.host && (
            <button
              type="button"
              className="btn btn-xs self-start"
              onClick={() => d.status.host && signIn(d.status.host)}
            >
              Sign in anyway
            </button>
          )}
        </div>
      ) : !d.status.loggedIn ? (
        <div className="flex flex-col gap-2 rounded-lg border vt-border p-3 text-[12px]">
          <p className="font-semibold">Sign in to {d.status.host}</p>
          <p className="vt-muted">
            {appName ? `${appName} uses` : "Uses"} the GitHub CLI's login. Sign-in opens in the
            Terminal tab and your browser.
          </p>
          <button
            type="button"
            className="btn btn-xs btn-primary self-start"
            onClick={() => d.status.host && signIn(d.status.host)}
          >
            Sign in
          </button>
        </div>
      ) : (
        <>
          <div className="text-[12px] vt-muted">
            {d.branch.branch ? (
              <span className="font-mono">{`${d.branch.branch} → ${d.branch.base ?? "?"}`}</span>
            ) : (
              <span>Detached HEAD</span>
            )}
            {d.branch.ahead > 0 && <span className="ml-2">{`${d.branch.ahead} not pushed`}</span>}
          </div>
          {d.prError ? (
            <div
              role="alert"
              className="flex flex-col gap-2 rounded-lg border border-error/40 p-3 text-[12px]"
            >
              <p className="text-error">{d.prError}</p>
              <button type="button" className="btn btn-xs self-start" onClick={q.reload}>
                Retry
              </button>
            </div>
          ) : d.pr ? (
            <>
              <PrCard
                pr={d.pr}
                folderId={folderId}
                ahead={d.branch.ahead}
                actions={actions}
                fromChat={chatForPr?.(d.pr.number)}
                onOpenChat={onOpenChat}
                onChanged={q.reload}
              />
              <Comments comments={d.comments} actions={actions} onOpenChanges={onOpenChanges} />
            </>
          ) : d.branch.branch ? (
            <CreatePr
              key={folderId}
              folderId={folderId}
              base={d.branch.base}
              chatId={chatId}
              actions={actions}
              onPrLinked={onPrLinked}
              onCreated={q.reload}
            />
          ) : null}
          {d.recent.length > 0 && (
            <section className="text-[12px]">
              <h3 className="mb-1 font-semibold">Recent pull requests</h3>
              <ul className="flex flex-col gap-0.5">
                {d.recent.map((p) => (
                  <li key={p.number}>
                    <button
                      type="button"
                      className="flex w-full items-center gap-2 text-left hover:underline"
                      onClick={() => actions.open(p.url)}
                    >
                      <span className={`rounded px-1 text-[10px] ${PILL[p.state]}`}>{p.state}</span>
                      <span className="font-mono vt-muted">#{p.number}</span>
                      <span className="truncate">{p.title}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </div>
  );
}
