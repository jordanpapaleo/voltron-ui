import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  codeScope,
  type FakeCodeBackend,
  fakeCodeBackend,
  unsigned,
} from "../test/fake-code-backend";
import type { FolderChangesView } from "./backend";
import { FilesView, type FilesViewProps } from "./FilesView";

const changes: FolderChangesView[] = [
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
          path: "src/app.ts",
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

let backend: FakeCodeBackend;
const onError = vi.fn();

beforeEach(() => {
  onError.mockReset();
  backend = fakeCodeBackend();
  backend.handle("gitChanges", () => changes);
  backend.handle("filesList", (folderId, dir) => {
    if (folderId === "f2")
      return [{ name: "main.tf", relPath: "main.tf", isDir: false, ignored: false }];
    if (!dir)
      return [
        { name: "src", relPath: "src", isDir: true, ignored: false },
        { name: "README.md", relPath: "README.md", isDir: false, ignored: false },
      ];
    return [{ name: "app.ts", relPath: "src/app.ts", isDir: false, ignored: false }];
  });
  backend.handle("filePreview", (_folderId, path) =>
    path === "README.md"
      ? { text: "# Hello", binary: false, truncated: false }
      : { text: null, binary: true, truncated: false },
  );
});

const touched = new Set(["/code/reno-fitness-lab/src/app.ts"]);
const renderView = (props: Partial<FilesViewProps> = {}) =>
  render(
    <FilesView
      backend={backend}
      scope={codeScope()}
      touchedPaths={touched}
      onError={onError}
      {...props}
    />,
  );

it("shows one root per folder with its parent path", async () => {
  renderView();
  expect(await screen.findByText("reno-fitness-lab")).toBeInTheDocument();
  expect(screen.getByText("rfl-infra")).toBeInTheDocument();
  expect(screen.getAllByText("/code").length).toBeGreaterThan(0);
});

it("expanding a directory loads its children once and shows markers", async () => {
  renderView();
  const src = await screen.findByRole("treeitem", { name: /src/ });
  await userEvent.click(src);
  const file = await screen.findByRole("treeitem", { name: /app\.ts/ });
  await vi.waitFor(() => expect(file).toHaveTextContent("M"));
  expect(file).toHaveTextContent("this chat");
  await userEvent.click(src);
  await userEvent.click(src);
  expect(backend.calls.filter((c) => c.cmd === "filesList" && c.args.dir === "src")).toHaveLength(
    1,
  );
});

it("clicking a file previews it; binary files say so", async () => {
  renderView();
  await userEvent.click(await screen.findByRole("treeitem", { name: /README\.md/ }));
  expect(await screen.findByText("# Hello")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("treeitem", { name: /src/ }));
  await userEvent.click(await screen.findByRole("treeitem", { name: /app\.ts/ }));
  expect(await screen.findByText("Binary file")).toBeInTheDocument();
});

it("a file's context menu opens in VS Code, reveals, and copies the path", async () => {
  const writeText = vi.fn(async () => {});
  Object.assign(navigator, { clipboard: { writeText } });
  renderView();
  const readme = await screen.findByRole("treeitem", { name: /README\.md/ });
  fireEvent.contextMenu(readme);
  await userEvent.click(screen.getByRole("menuitem", { name: "Open in VS Code" }));
  expect(backend.calls).toContainEqual({
    cmd: "fileOpenInVscode",
    args: { folderId: "f1", path: "README.md" },
  });
  fireEvent.contextMenu(readme);
  await userEvent.click(screen.getByRole("menuitem", { name: "Reveal in Finder" }));
  expect(backend.calls).toContainEqual({
    cmd: "revealItemInDir",
    args: { path: "/code/reno-fitness-lab/README.md" },
  });
  fireEvent.contextMenu(readme);
  await userEvent.click(screen.getByRole("menuitem", { name: "Copy path" }));
  expect(writeText).toHaveBeenCalledWith("/code/reno-fitness-lab/README.md");
});

it("reports a failed reveal", async () => {
  backend.handle("revealItemInDir", () => {
    throw new Error("nope");
  });
  renderView();
  fireEvent.contextMenu(await screen.findByRole("treeitem", { name: /README\.md/ }));
  await userEvent.click(screen.getByRole("menuitem", { name: "Reveal in Finder" }));
  await vi.waitFor(() =>
    expect(onError).toHaveBeenCalledWith("Couldn't reveal the file", expect.anything()),
  );
});

it("has no Add folder to workspace button (that lives in Edit workspace)", async () => {
  renderView();
  await screen.findByRole("treeitem", { name: /README\.md/ });
  expect(screen.queryByRole("button", { name: "Add folder to workspace" })).not.toBeInTheDocument();
});

it("re-lists folders when the refresh key changes (new files appear)", async () => {
  const view = renderView({ refreshKey: 0 });
  await screen.findByRole("treeitem", { name: /README\.md/ });
  backend.handle("filesList", (folderId, dir) =>
    folderId === "f1" && !dir
      ? [
          { name: "src", relPath: "src", isDir: true, ignored: false },
          { name: "NEW.md", relPath: "NEW.md", isDir: false, ignored: false },
          { name: "README.md", relPath: "README.md", isDir: false, ignored: false },
        ]
      : [],
  );
  view.rerender(
    <FilesView
      backend={backend}
      scope={codeScope()}
      touchedPaths={touched}
      onError={onError}
      refreshKey={1}
    />,
  );
  expect(await screen.findByRole("treeitem", { name: /NEW\.md/ })).toBeInTheDocument();
});

it("git-ignored entries and everything inside them are dimmed", async () => {
  backend.handle("filesList", (_folderId, dir) =>
    !dir
      ? [
          { name: "node_modules", relPath: "node_modules", isDir: true, ignored: true },
          { name: ".github", relPath: ".github", isDir: true, ignored: false },
        ]
      : [{ name: "react", relPath: "node_modules/react", isDir: true, ignored: false }],
  );
  renderView({ scope: codeScope({ folders: [codeScope().folders[0]] }) });
  const nm = await screen.findByRole("treeitem", { name: /node_modules/ });
  expect(nm).toHaveAttribute("title", "Ignored by git");
  expect(screen.getByRole("treeitem", { name: /\.github/ })).not.toHaveAttribute("title");
  await userEvent.click(nm);
  expect(await screen.findByRole("treeitem", { name: /react/ })).toHaveAttribute(
    "title",
    "Ignored by git",
  );
});

it("a missing folder says so", async () => {
  renderView({
    scope: codeScope({
      folders: [{ id: "f9", path: "/gone/old", name: "old", exists: false }],
    }),
  });
  expect(await screen.findByText("Folder missing")).toBeInTheDocument();
});
