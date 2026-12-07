// Files and Changes on a host's change list (`changes`): the host loads it
// once per refresh and both views show it, so neither scans git itself.
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { codeScope, fakeCodeBackend, unsigned } from "../test/fake-code-backend";
import type { FolderChangesView } from "./backend";
import { ChangesView } from "./ChangesView";
import { FilesView } from "./FilesView";

const folders: FolderChangesView[] = [
  {
    folderId: "f1",
    name: "reno-fitness-lab",
    path: "/code/reno-fitness-lab",
    signing: unsigned,
    changes: {
      isRepo: true,
      branch: "main",
      ahead: 0,
      files: [
        {
          path: "app.ts",
          status: "Modified",
          oldPath: null,
          added: 1,
          removed: 0,
          binary: false,
        },
      ],
    },
  },
];

function backendWithFiles() {
  const backend = fakeCodeBackend();
  backend.handle("gitChanges", () => folders);
  backend.handle("filesList", (folderId) =>
    folderId === "f1" ? [{ name: "app.ts", relPath: "app.ts", isDir: false, ignored: false }] : [],
  );
  return backend;
}

const gitScans = (backend: ReturnType<typeof fakeCodeBackend>) =>
  backend.calls.filter((c) => c.cmd === "gitChanges").length;

it("FilesView shows the host's changes and never loads its own, also on refresh", async () => {
  const backend = backendWithFiles();
  const changes = { data: folders, reload: vi.fn() };
  const view = render(
    <FilesView backend={backend} scope={codeScope()} changes={changes} refreshKey={0} />,
  );
  const row = await screen.findByRole("treeitem", { name: /app\.ts/ });
  expect(within(row).getByText("M")).toBeInTheDocument();
  view.rerender(
    <FilesView backend={backend} scope={codeScope()} changes={changes} refreshKey={1} />,
  );
  await screen.findByRole("treeitem", { name: /app\.ts/ });
  expect(gitScans(backend)).toBe(0);
});

it("ChangesView shows the host's changes and never loads its own, also on refresh", async () => {
  const backend = backendWithFiles();
  const changes = { data: folders, reload: vi.fn() };
  const view = render(
    <ChangesView backend={backend} scope={codeScope()} changes={changes} refreshKey={0} />,
  );
  await screen.findByRole("region", { name: "reno-fitness-lab" });
  view.rerender(
    <ChangesView backend={backend} scope={codeScope()} changes={changes} refreshKey={1} />,
  );
  expect(gitScans(backend)).toBe(0);
});

it("ChangesView waits for the host's first load", () => {
  const backend = backendWithFiles();
  render(
    <ChangesView backend={backend} scope={codeScope()} changes={{ data: null, reload: vi.fn() }} />,
  );
  expect(screen.getByText("Loading changes…")).toBeInTheDocument();
  expect(gitScans(backend)).toBe(0);
});

describe("a commit on the host's changes reloads them once", () => {
  async function commit(onChanged?: () => void) {
    const backend = backendWithFiles();
    backend.handle("gitCommitPush", () => ({
      commit: "abc1234",
      pushed: true,
      pushError: null,
      signed: false,
    }));
    const changes = { data: folders, reload: vi.fn() };
    render(
      <ChangesView backend={backend} scope={codeScope()} changes={changes} onChanged={onChanged} />,
    );
    await userEvent.type(
      await screen.findByLabelText("Commit message for reno-fitness-lab"),
      "Ship it",
    );
    await userEvent.click(screen.getByRole("button", { name: "Commit & Push reno-fitness-lab" }));
    await vi.waitFor(() => expect(backend.calls.some((c) => c.cmd === "gitCommitPush")).toBe(true));
    return { backend, changes };
  }

  it("through onChanged (the host's refresh) when given, not a second reload", async () => {
    const onChanged = vi.fn();
    const { backend, changes } = await commit(onChanged);
    await vi.waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
    expect(changes.reload).not.toHaveBeenCalled();
    expect(gitScans(backend)).toBe(0);
  });

  it("through the host's reload when there is no onChanged", async () => {
    const { changes } = await commit();
    await vi.waitFor(() => expect(changes.reload).toHaveBeenCalledTimes(1));
  });
});
