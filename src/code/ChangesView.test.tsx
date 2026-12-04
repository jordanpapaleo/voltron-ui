import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  codeScope,
  type FakeCodeBackend,
  fakeCodeBackend,
  unsigned,
} from "../test/fake-code-backend";
import type { FolderChangesView, SigningInfo } from "./backend";
import { ChangesView, type ChangesViewProps } from "./ChangesView";

const folders: FolderChangesView[] = [
  {
    folderId: "f1",
    name: "reno-fitness-lab",
    path: "/code/reno-fitness-lab",
    signing: unsigned,
    changes: {
      isRepo: true,
      branch: "feat/oauth",
      ahead: 2,
      files: [
        {
          path: "app/page.tsx",
          status: "Untracked",
          oldPath: null,
          added: 84,
          removed: 0,
          binary: false,
        },
        {
          path: "app/route.ts",
          status: "Modified",
          oldPath: null,
          added: 21,
          removed: 3,
          binary: false,
        },
      ],
    },
  },
  {
    folderId: "f2",
    name: "notes",
    path: "/code/notes",
    signing: unsigned,
    changes: { isRepo: false, branch: null, ahead: 0, files: [] },
  },
];

let backend: FakeCodeBackend;
const onError = vi.fn();
const onInfo = vi.fn();
const onChanged = vi.fn();
const onReview = vi.fn();

beforeEach(() => {
  for (const f of [onError, onInfo, onChanged, onReview]) f.mockReset();
  backend = fakeCodeBackend();
  backend.handle("gitChanges", () => folders);
  backend.handle("gitFileDiff", () => ({
    truncated: false,
    binary: false,
    hunks: [
      {
        header: "@@ -1,2 +1,2 @@",
        lines: [
          { kind: "Del", oldNo: 1, newNo: null, text: "old line" },
          { kind: "Add", oldNo: null, newNo: 1, text: "new line" },
        ],
      },
    ],
  }));
});

const touched = new Set(["/code/reno-fitness-lab/app/route.ts"]);
async function renderView(props: Partial<ChangesViewProps> = {}) {
  const view = render(
    <ChangesView
      backend={backend}
      scope={codeScope()}
      touchedPaths={touched}
      onError={onError}
      onInfo={onInfo}
      onChanged={onChanged}
      onReview={onReview}
      {...props}
    />,
  );
  await screen.findByRole("region", { name: "reno-fitness-lab" });
  return view;
}

it("says it's loading until the changes arrive", () => {
  backend.handle("gitChanges", () => new Promise(() => {}));
  render(<ChangesView backend={backend} scope={codeScope()} />);
  expect(screen.getByText("Loading changes…")).toBeInTheDocument();
});

it("shows one section per folder with branch and totals", async () => {
  await renderView();
  const section = screen.getByRole("region", { name: "reno-fitness-lab" });
  expect(within(section).getByText("feat/oauth")).toBeInTheDocument();
  expect(within(section).getByText("+105")).toBeInTheDocument();
  expect(within(section).getAllByText("−3")[0]).toBeInTheDocument();
  expect(within(section).getByText("A")).toBeInTheDocument();
  expect(within(section).getByText("M")).toBeInTheDocument();
  expect(
    within(screen.getByRole("region", { name: "notes" })).getByText("Not a git repository"),
  ).toBeInTheDocument();
  expect(backend.calls).toContainEqual({ cmd: "gitChanges", args: { scopeId: "w1" } });
});

it("selecting a file shows its diff with added lines tinted", async () => {
  await renderView();
  await userEvent.click(screen.getByRole("button", { name: /app\/route\.ts/ }));
  const added = await screen.findByText("new line");
  expect(added.closest("[data-kind]")).toHaveAttribute("data-kind", "Add");
  expect(backend.calls).toContainEqual({
    cmd: "gitFileDiff",
    args: { folderId: "f1", path: "app/route.ts" },
  });
});

it("marks files this chat changed and can filter to them", async () => {
  await renderView();
  const row = screen.getByRole("button", { name: /app\/route\.ts/ });
  expect(within(row).getByText("this chat")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("checkbox", { name: "This chat only" }));
  expect(screen.queryByRole("button", { name: /app\/page\.tsx/ })).not.toBeInTheDocument();
});

it("Commit & Push needs a message, commits the listed files, and shows a push error", async () => {
  backend.handle("gitCommitPush", () => ({
    commit: "abc1234",
    pushed: false,
    pushError: "rejected: non-fast-forward",
    signed: false,
  }));
  await renderView();
  const button = screen.getByRole("button", { name: "Commit & Push reno-fitness-lab" });
  expect(button).toBeDisabled();
  await userEvent.type(
    screen.getByLabelText("Commit message for reno-fitness-lab"),
    "Add consent page",
  );
  await userEvent.click(button);
  expect(backend.calls).toContainEqual({
    cmd: "gitCommitPush",
    args: { folderId: "f1", paths: ["app/page.tsx", "app/route.ts"], message: "Add consent page" },
  });
  expect(await screen.findByText(/rejected: non-fast-forward/)).toBeInTheDocument();
  expect(onError.mock.calls.at(-1)?.[0]).toMatch(/Committed abc1234/);
  expect(onChanged).toHaveBeenCalled();
});

it("with This chat only, Commit & Push commits just the visible files", async () => {
  await renderView();
  await userEvent.click(screen.getByRole("checkbox", { name: "This chat only" }));
  await userEvent.type(screen.getByLabelText("Commit message for reno-fitness-lab"), "Route only");
  await userEvent.click(screen.getByRole("button", { name: "Commit & Push reno-fitness-lab" }));
  expect(backend.calls).toContainEqual({
    cmd: "gitCommitPush",
    args: { folderId: "f1", paths: ["app/route.ts"], message: "Route only" },
  });
});

it("Commit & Push is disabled when the filter hides every file", async () => {
  // A chat that edited nothing.
  await renderView({ touchedPaths: new Set() });
  await userEvent.click(screen.getByRole("checkbox", { name: "This chat only" }));
  await userEvent.type(screen.getByLabelText("Commit message for reno-fitness-lab"), "x");
  expect(screen.getByRole("button", { name: "Commit & Push reno-fitness-lab" })).toBeDisabled();
});

it("a failed push stays visible after the folder is clean, and shows as an error", async () => {
  backend.handle("gitCommitPush", () => ({
    commit: "abc1234",
    pushed: false,
    pushError: "rejected: non-fast-forward",
    signed: false,
  }));
  await renderView();
  const clean = [{ ...folders[0], changes: { ...folders[0].changes, files: [], ahead: 3 } }];
  backend.handle("gitChanges", () => clean);
  await userEvent.type(screen.getByLabelText("Commit message for reno-fitness-lab"), "x");
  await userEvent.click(screen.getByRole("button", { name: "Commit & Push reno-fitness-lab" }));
  // The view reloads its changes after a commit.
  expect(await screen.findByText("↑3 not pushed")).toBeInTheDocument();
  expect(screen.getByRole("alert")).toHaveTextContent("rejected: non-fast-forward");
  expect(onError.mock.calls.some(([m]) => /Push failed/.test(m))).toBe(true);
});

it("reloads when the refresh key changes", async () => {
  const view = await renderView({ refreshKey: 0 });
  backend.handle("gitChanges", () => [{ ...folders[0], name: "renamed" }]);
  view.rerender(<ChangesView backend={backend} scope={codeScope()} refreshKey={1} />);
  expect(await screen.findByRole("region", { name: "renamed" })).toBeInTheDocument();
});

describe("signing", () => {
  const onePassword: SigningInfo = {
    enabled: true,
    format: "Ssh",
    program: "/Applications/1Password.app/Contents/MacOS/op-ssh-sign",
    keyConfigured: true,
    onePassword: true,
  };
  const signed = (s: SigningInfo) => [{ ...folders[0], signing: s }];

  it("shows how commits are signed", async () => {
    backend.handle("gitChanges", () => signed(onePassword));
    const view = await renderView();
    expect(screen.getByText("Signed · 1Password")).toBeInTheDocument();
    view.unmount();
    backend.handle("gitChanges", () =>
      signed({ ...onePassword, onePassword: false, program: null }),
    );
    const again = await renderView();
    expect(screen.getByText("Signed · SSH")).toBeInTheDocument();
    again.unmount();
    backend.handle("gitChanges", () => signed(unsigned));
    await renderView();
    expect(screen.getByText("Unsigned")).toBeInTheDocument();
  });

  it("a workspace that requires signing blocks unsigned commits with how to fix it", async () => {
    backend.handle("gitChanges", () => signed(unsigned));
    await renderView({ requireSigned: true });
    await userEvent.type(screen.getByLabelText("Commit message for reno-fitness-lab"), "x");
    expect(screen.getByRole("button", { name: "Commit & Push reno-fitness-lab" })).toBeDisabled();
    expect(screen.getByText(/Signing isn't set up for this repo/)).toBeInTheDocument();
  });

  it("the commit notice says whether it was signed", async () => {
    backend.handle("gitChanges", () => signed(onePassword));
    backend.handle("gitCommitPush", () => ({
      commit: "abc1234",
      pushed: true,
      pushError: null,
      signed: true,
    }));
    await renderView({ requireSigned: true });
    await userEvent.type(screen.getByLabelText("Commit message for reno-fitness-lab"), "x");
    await userEvent.click(screen.getByRole("button", { name: "Commit & Push reno-fitness-lab" }));
    await vi.waitFor(() =>
      expect(onInfo).toHaveBeenLastCalledWith("Committed abc1234 (signed) and pushed"),
    );
  });
});

it("each folder offers a review by either model family", async () => {
  await renderView();
  const section = screen.getAllByRole("region")[0];
  await userEvent.click(within(section).getByRole("button", { name: "Review changes" }));
  expect(screen.getByRole("menuitem", { name: "Review with Claude…" })).toBeInTheDocument();
  await userEvent.click(screen.getByRole("menuitem", { name: "Review with OpenAI…" }));
  expect(onReview).toHaveBeenCalledWith("f1", "codex");
});

it("offers no review without onReview", async () => {
  await renderView({ onReview: undefined });
  expect(screen.queryByRole("button", { name: "Review changes" })).not.toBeInTheDocument();
});
