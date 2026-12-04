import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { codeScope, type FakeCodeBackend, fakeCodeBackend } from "../test/fake-code-backend";
import type { GhStatus, PullRequest, ReviewComment } from "./backend";
import { PrView, type PrViewProps } from "./PrView";

const signedIn: GhStatus = {
  installed: true,
  host: "github.com",
  loggedIn: true,
  repo: "o/r",
  reason: null,
  knownHost: true,
};
const branch = { branch: "feat/oauth", base: "main", ahead: 2, hasUpstream: true };
const pr: PullRequest = {
  number: 142,
  title: "OAuth consent screen",
  url: "https://github.com/o/r/pull/142",
  state: "Open",
  head: "feat/oauth",
  base: "main",
  author: "jp",
  additions: 105,
  deletions: 3,
  changedFiles: 4,
  reviewDecision: "CHANGES_REQUESTED",
  updatedAt: new Date().toISOString(),
  checks: [
    { name: "test", bucket: "pass", link: "https://ci/1", durationSecs: 125 },
    { name: "lint", bucket: "fail", link: "https://ci/2", durationSecs: 40 },
  ],
  reviews: [{ author: "sam", state: "CHANGES_REQUESTED" }],
};
const comments: ReviewComment[] = [
  {
    id: 7,
    author: "sam",
    path: "app/route.ts",
    line: 12,
    body: "Use the shared client",
    url: "https://github.com/o/r/pull/142#discussion_r7",
  },
];

let backend: FakeCodeBackend;
const onError = vi.fn();
const onInfo = vi.fn();
const onChanged = vi.fn();
const sendToAgent = vi.fn(async (_chatId: string, _text: string) => {});
const openTerminal = vi.fn();
const onPrLinked = vi.fn();
const onPrLoaded = vi.fn();
const onOpenChat = vi.fn();
const onOpenChanges = vi.fn();

beforeEach(() => {
  for (const f of [
    onError,
    onInfo,
    onChanged,
    sendToAgent,
    openTerminal,
    onPrLinked,
    onPrLoaded,
    onOpenChat,
    onOpenChanges,
  ])
    f.mockClear();
  backend = fakeCodeBackend();
  backend.handle("ghStatus", () => signedIn);
  backend.handle("gitBranchInfo", () => branch);
  backend.handle("ghPr", () => pr);
  backend.handle("ghRecentPrs", () => [
    { number: 139, title: "Older", url: "u", state: "Merged", updatedAt: "x" },
  ]);
  backend.handle("ghReviewComments", () => comments);
});

const props = (over: Partial<PrViewProps> = {}): PrViewProps => ({
  backend,
  scope: codeScope(),
  chatId: "c1",
  appName: "Forge",
  onError,
  onInfo,
  onChanged,
  sendToAgent,
  openTerminal,
  onPrLinked,
  onPrLoaded,
  chatForPr: (n) => (n === 142 ? { id: "c1", title: "OAuth consent screen" } : undefined),
  onOpenChat,
  onOpenChanges,
  ...over,
});
const renderView = (over: Partial<PrViewProps> = {}) => render(<PrView {...props(over)} />);

it("tells you to install gh when it's missing", async () => {
  backend.handle("ghStatus", () => ({ ...signedIn, installed: false, loggedIn: false }));
  renderView();
  expect(await screen.findByText(/Install the GitHub CLI/)).toBeInTheDocument();
});

it("names the host to sign in to and opens a terminal sign-in", async () => {
  backend.handle("ghStatus", () => ({ ...signedIn, host: "ghe.corp.com", loggedIn: false }));
  backend.handle("ghSignIn", () => ({ id: "t9", title: "gh auth login" }));
  renderView();
  expect(await screen.findByText(/Sign in to ghe\.corp\.com/)).toBeInTheDocument();
  expect(screen.getByText(/Forge uses the GitHub CLI's login/)).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
  expect(backend.calls).toContainEqual({
    cmd: "ghSignIn",
    args: { scopeId: "w1", host: "ghe.corp.com" },
  });
  // It opens a Terminal tab on the sign-in session.
  await vi.waitFor(() =>
    expect(openTerminal).toHaveBeenCalledWith({ id: "t9", title: "gh auth login" }),
  );
});

it("explains a repo with no GitHub remote", async () => {
  backend.handle("ghStatus", () => ({ ...signedIn, host: null, repo: null, reason: "No remote" }));
  renderView();
  expect(await screen.findByText(/No remote/)).toBeInTheDocument();
});

it("shows the branch line, PR card, checks and review state", async () => {
  renderView();
  expect(await screen.findByText("feat/oauth → main")).toBeInTheDocument();
  expect(screen.getByText("2 not pushed")).toBeInTheDocument();
  const card = await screen.findByRole("region", { name: "Pull request #142" });
  expect(within(card).getByText("Open")).toBeInTheDocument();
  expect(within(card).getByText("1 of 2 passed")).toBeInTheDocument();
  expect(within(card).getByText("Changes requested")).toBeInTheDocument();
  await userEvent.click(within(card).getByText(/from chat “OAuth consent screen”/));
  expect(onOpenChat).toHaveBeenCalledWith("c1");
  await userEvent.click(within(card).getAllByRole("button", { name: /Logs/ })[1]);
  expect(backend.calls).toContainEqual({ cmd: "openUrl", args: { url: "https://ci/2" } });
});

it("Send to agent puts a review comment into the chat", async () => {
  renderView();
  await userEvent.click(await screen.findByRole("button", { name: "Send to agent" }));
  expect(sendToAgent).toHaveBeenCalledWith(
    "c1",
    "Address this review comment from sam on app/route.ts:12:\n\nUse the shared client",
  );
});

it("a comment's path opens Changes", async () => {
  renderView();
  await userEvent.click(await screen.findByRole("button", { name: "app/route.ts:12" }));
  expect(onOpenChanges).toHaveBeenCalled();
});

it("without a chat, sending to the agent says to open one", async () => {
  renderView({ chatId: null });
  await userEvent.click(await screen.findByRole("button", { name: "Send to agent" }));
  expect(sendToAgent).not.toHaveBeenCalled();
  expect(onError).toHaveBeenCalledWith("Open a chat to send this to the agent.");
});

it("failing checks can be sent to the agent", async () => {
  renderView();
  await userEvent.click(await screen.findByRole("button", { name: "Ask agent to fix checks" }));
  expect(sendToAgent.mock.calls[0]?.[1]).toMatch(/lint.*https:\/\/ci\/2/s);
});

it("Push N commits pushes", async () => {
  renderView();
  await userEvent.click(await screen.findByRole("button", { name: "Push 2 commits" }));
  expect(backend.calls.some((c) => c.cmd === "gitPush")).toBe(true);
  await vi.waitFor(() => expect(onInfo).toHaveBeenCalledWith("Pushed 2 commits"));
});

it("with no PR, offers a prefilled form and creates a draft linked to the chat", async () => {
  backend.handle("ghPr", () => null);
  backend.handle("gitCommitsSince", () => ["Add consent page", "Wire route"]);
  backend.handle("ghCreatePr", () => pr);
  renderView();
  expect(await screen.findByText("No pull request for this branch")).toBeInTheDocument();
  expect(await screen.findByDisplayValue("Add consent page")).toBeInTheDocument();
  expect(screen.getByLabelText("Description")).toHaveValue("- Add consent page\n- Wire route");
  await userEvent.click(screen.getByRole("button", { name: "Create as draft" }));
  expect(backend.calls).toContainEqual({
    cmd: "ghCreatePr",
    args: {
      folderId: "f1",
      title: "Add consent page",
      body: "- Add consent page\n- Wire route",
      draft: true,
      base: "main",
      chatId: "c1",
    },
  });
  await vi.waitFor(() => expect(onPrLinked).toHaveBeenCalledWith("c1", pr));
  expect(onInfo).toHaveBeenCalledWith("Opened pull request #142");
});

it("the repo switcher shows each folder", async () => {
  renderView();
  await screen.findByRole("region", { name: "Pull request #142" });
  await userEvent.click(screen.getByRole("button", { name: "rfl-infra" }));
  await vi.waitFor(() =>
    expect(backend.calls.some((c) => c.cmd === "ghStatus" && c.args.folderId === "f2")).toBe(true),
  );
});

it("a gh error shows a message with Retry, and the branch line still shows", async () => {
  backend.handle("ghPr", () => {
    throw "Your GitHub token isn't authorized for this organization's SSO.";
  });
  renderView();
  expect(await screen.findByText(/authorized for this organization's SSO/)).toBeInTheDocument();
  expect(screen.getByText("feat/oauth → main")).toBeInTheDocument();
  backend.handle("ghPr", () => pr);
  await userEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByRole("region", { name: "Pull request #142" })).toBeInTheDocument();
});

it("a detached HEAD says so and offers no PR form", async () => {
  backend.handle("gitBranchInfo", () => ({
    branch: null,
    base: "main",
    ahead: 0,
    hasUpstream: false,
  }));
  backend.handle("ghPr", () => null);
  renderView();
  expect(await screen.findByText("Detached HEAD")).toBeInTheDocument();
  expect(screen.queryByText("No pull request for this branch")).not.toBeInTheDocument();
});

it("reports each loaded PR so the app can keep the chat's PR badge in step", async () => {
  backend.handle("ghPr", () => ({ ...pr, state: "Merged" }));
  renderView();
  await screen.findByRole("region", { name: "Pull request #142" });
  await vi.waitFor(() =>
    expect(onPrLoaded).toHaveBeenCalledWith(expect.objectContaining({ state: "Merged" })),
  );
});

it("switching folders resets the create form", async () => {
  backend.handle("ghPr", () => null);
  backend.handle("gitCommitsSince", (folderId) => (folderId === "f1" ? ["From A"] : ["From B"]));
  renderView();
  expect(await screen.findByDisplayValue("From A")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "rfl-infra" }));
  expect(await screen.findByDisplayValue("From B")).toBeInTheDocument();
  expect(screen.queryByDisplayValue("From A")).not.toBeInTheDocument();
});

it("an unknown host explains itself and offers Sign in anyway", async () => {
  backend.handle("ghStatus", () => ({
    ...signedIn,
    host: "git.corp.com",
    loggedIn: false,
    knownHost: false,
    reason: "Not a known GitHub host (git.corp.com) — if it's GitHub Enterprise, sign in with gh",
  }));
  renderView();
  expect(await screen.findByText(/Not a known GitHub host/)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Sign in anyway" })).toBeInTheDocument();
});

it("re-checks after the sign-in session finishes", async () => {
  backend.handle("ghStatus", () => ({ ...signedIn, loggedIn: false }));
  backend.handle("ghSignIn", () => ({ id: "t9", title: "gh" }));
  renderView();
  await userEvent.click(await screen.findByRole("button", { name: "Sign in" }));
  await vi.waitFor(() => expect(openTerminal).toHaveBeenCalled());
  const before = backend.calls.filter((c) => c.cmd === "ghStatus").length;
  backend.handle("ghStatus", () => signedIn);
  await act(async () => backend.exitTerminal("t9"));
  await vi.waitFor(() =>
    expect(backend.calls.filter((c) => c.cmd === "ghStatus").length).toBeGreaterThan(before),
  );
  expect(onChanged).toHaveBeenCalledWith({ force: true });
});

it("refresh keys reload GitHub at most once a minute", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ["Date"] });
  try {
    const view = renderView({ refreshKey: 0 });
    await screen.findByRole("region", { name: "Pull request #142" });
    const count = () => backend.calls.filter((c) => c.cmd === "ghStatus").length;
    const before = count();
    view.rerender(<PrView {...props({ refreshKey: 1 })} />);
    await act(async () => {});
    expect(count()).toBe(before);
    vi.setSystemTime(Date.now() + 61_000);
    view.rerender(<PrView {...props({ refreshKey: 2 })} />);
    await vi.waitFor(() => expect(count()).toBeGreaterThan(before));
  } finally {
    vi.useRealTimers();
  }
});
