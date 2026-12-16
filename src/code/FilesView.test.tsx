import { undo } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import {
  codeScope,
  deferred,
  type FakeCodeBackend,
  fakeCodeBackend,
  unsigned,
} from "../test/fake-code-backend";
import { FileChangedError, type FolderChangesView } from "./backend";
import {
  EDIT_LIMIT_BYTES,
  type EditorFile,
  FileEditorView,
  type FileEditorViewProps,
} from "./FileEditor";
import { FilesView as Tree, type FilesViewProps as TreeProps } from "./FilesView";
import { unsavedFiles } from "./unsaved";

// The Files tree and an Editor together, as the tools wire them: clicking a
// file in the tree opens it in the editor below (the Dock placement and
// preview tabs are tested in tools.test.tsx and editor-placement.test.ts).
type FilesViewProps = Omit<TreeProps, "onOpenFile"> &
  Pick<FileEditorViewProps, "onChanged" | "onDirtyChange"> & {
    onOpenFile?: TreeProps["onOpenFile"];
  };
function FilesView({ onChanged, onDirtyChange, onOpenFile, ...tree }: FilesViewProps) {
  const [file, setFile] = useState<EditorFile | null>(null);
  return (
    <>
      <Tree
        {...tree}
        onOpenFile={(f, options) => {
          setFile(f);
          onOpenFile?.(f, options);
        }}
      />
      {file && (
        <FileEditorView
          key={`${file.folderId}:${file.path}`}
          backend={tree.backend}
          scope={tree.scope}
          file={file}
          refreshKey={tree.refreshKey}
          onError={tree.onError}
          onChanged={onChanged}
          onDirtyChange={onDirtyChange}
        />
      )}
    </>
  );
}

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
const onChanged = vi.fn();
const writeText = vi.fn(async (_text: string) => {});

beforeEach(() => {
  onError.mockReset();
  onChanged.mockReset();
  writeText.mockReset();
  Object.assign(navigator, { clipboard: { writeText } });
  backend = fakeCodeBackend();
  backend.handle("gitChanges", () => changes);
  backend.handle("filesList", (folderId, dir) => {
    if (folderId === "f2")
      return [{ name: "main.tf", relPath: "main.tf", isDir: false, ignored: false }];
    if (!dir)
      return [
        { name: "src", relPath: "src", isDir: true, ignored: false },
        { name: "README.txt", relPath: "README.txt", isDir: false, ignored: false },
      ];
    return [{ name: "app.ts", relPath: "src/app.ts", isDir: false, ignored: false }];
  });
  backend.handle("filePreview", (_folderId, path) =>
    path === "README.txt"
      ? { text: "# Hello", binary: false, truncated: false }
      : path === "src/app.ts"
        ? { text: "const a = 1;\n", binary: false, truncated: false }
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
      onChanged={onChanged}
      {...props}
    />,
  );

/** The open editor's CodeMirror view. */
function editor(): EditorView {
  const dom = document.querySelector(".cm-editor");
  const view = dom && EditorView.findFromDOM(dom as HTMLElement);
  if (!view) throw new Error("no editor open");
  return view;
}
const editorText = () => editor().state.doc.toString();
const type = (text: string) =>
  act(() => {
    const v = editor();
    v.dispatch({ changes: { from: v.state.doc.length, insert: text } });
  });
const save = () => fireEvent.keyDown(editor().contentDOM, { key: "s", metaKey: true });

async function openFile(name: RegExp) {
  await userEvent.click(await screen.findByRole("treeitem", { name }));
  await vi.waitFor(() => editor());
}
async function openApp() {
  await userEvent.click(await screen.findByRole("treeitem", { name: /src/ }));
  await openFile(/app\.ts/);
}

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

it("clicking a file opens it in an editor with line numbers; binary files say so", async () => {
  backend.handle("filePreview", (_folderId, path) =>
    path === "README.txt"
      ? { text: "# Hello", binary: false, truncated: false }
      : { text: null, binary: true, truncated: false },
  );
  renderView();
  await openFile(/README\.txt/);
  expect(editorText()).toBe("# Hello");
  expect(document.querySelector(".cm-lineNumbers")).not.toBeNull();
  expect(screen.getByRole("textbox", { name: "README.txt" })).toHaveAttribute(
    "contenteditable",
    "true",
  );
  await userEvent.click(screen.getByRole("treeitem", { name: /src/ }));
  await userEvent.click(await screen.findByRole("treeitem", { name: /app\.ts/ }));
  expect(await screen.findByText("Binary file")).toBeInTheDocument();
  expect(document.querySelector(".cm-editor")).toBeNull();
});

it("colours code by language", async () => {
  renderView();
  await openApp();
  // The TypeScript language loads on demand, then tokens get highlight classes.
  await vi.waitFor(() =>
    expect(editor().contentDOM.querySelector(".cm-line span[class]")).not.toBeNull(),
  );
});

it("⌘S saves the edited text, clears the unsaved dot and refreshes", async () => {
  renderView();
  await openApp();
  expect(screen.queryByLabelText("Unsaved changes")).not.toBeInTheDocument();
  type("const b = 2;\n");
  expect(screen.getByLabelText("Unsaved changes")).toBeInTheDocument();
  save();
  await vi.waitFor(() =>
    expect(backend.calls).toContainEqual({
      cmd: "fileWrite",
      args: {
        scopeId: "w1",
        folderId: "f1",
        path: "src/app.ts",
        contents: "const a = 1;\nconst b = 2;\n",
        expectedVersion: null,
      },
    }),
  );
  await vi.waitFor(() =>
    expect(screen.queryByLabelText("Unsaved changes")).not.toBeInTheDocument(),
  );
  expect(onChanged).toHaveBeenCalledTimes(1);
  expect(onError).not.toHaveBeenCalled();
});

it("⌘S with nothing changed writes nothing", async () => {
  renderView();
  await openApp();
  save();
  await new Promise((r) => setTimeout(r, 0));
  expect(backend.calls.some((c) => c.cmd === "fileWrite")).toBe(false);
});

it("a failed save is reported and stays unsaved", async () => {
  backend.handle("fileWrite", () => {
    throw new Error("disk full");
  });
  renderView();
  await openApp();
  type("x");
  save();
  await vi.waitFor(() =>
    expect(onError).toHaveBeenCalledWith("Couldn't save the file", expect.any(Error)),
  );
  expect(screen.getByLabelText("Unsaved changes")).toBeInTheDocument();
  expect(onChanged).not.toHaveBeenCalled();
});

it("switching files without unsaved changes doesn't ask", async () => {
  renderView();
  await openApp();
  await openFile(/README\.txt/);
  await vi.waitFor(() => expect(editorText()).toBe("# Hello"));
  expect(backend.calls.some((c) => c.cmd === "confirm")).toBe(false);
});

it("reports unsaved changes to the app", async () => {
  const onDirtyChange = vi.fn();
  renderView({ onDirtyChange });
  await openApp();
  type("x");
  expect(onDirtyChange).toHaveBeenLastCalledWith(true);
  save();
  await vi.waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(false));
});

it("a file over the edit limit opens read-only and says why", async () => {
  backend.handle("filePreview", () => ({
    text: "a".repeat(EDIT_LIMIT_BYTES + 1),
    binary: false,
    truncated: false,
  }));
  renderView();
  await openFile(/README\.txt/);
  expect(screen.getByText(/Read-only: larger than 1 MB/)).toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: "README.txt" })).toHaveAttribute(
    "contenteditable",
    "false",
  );
});

it("a truncated file opens read-only and says only the start is shown", async () => {
  backend.handle("filePreview", () => ({ text: "start", binary: false, truncated: true }));
  renderView();
  await openFile(/README\.txt/);
  expect(screen.getByText(/Read-only: larger than 1 MB; showing the start/)).toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: "README.txt" })).toHaveAttribute(
    "contenteditable",
    "false",
  );
});

it("a file that isn't UTF-8 opens read-only", async () => {
  backend.handle("filePreview", () => ({
    text: "caf\uFFFD",
    binary: false,
    truncated: false,
    lossy: true,
  }));
  renderView();
  await openFile(/README\.txt/);
  expect(screen.getByText(/Read-only: not UTF-8 text/)).toBeInTheDocument();
});

it("a file in a read-only folder opens read-only", async () => {
  renderView({
    scope: codeScope({ folders: [{ ...codeScope().folders[0], readOnly: true }] }),
  });
  await openFile(/README\.txt/);
  expect(screen.getByText(/Read-only: this folder is read-only/)).toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: "README.txt" })).toHaveAttribute(
    "contenteditable",
    "false",
  );
});

describe("changes on disk", () => {
  /** README.txt on "disk": its text and version, which tests change. */
  let disk: { text: string; version: string };
  beforeEach(() => {
    disk = { text: "# Hello", version: "v1" };
    backend.handle("filePreview", () => ({
      text: disk.text,
      binary: false,
      truncated: false,
      version: disk.version,
    }));
  });
  const rerenderWith = (view: ReturnType<typeof renderView>, refreshKey: number) =>
    view.rerender(
      <FilesView
        backend={backend}
        scope={codeScope()}
        touchedPaths={touched}
        onError={onError}
        onChanged={onChanged}
        refreshKey={refreshKey}
      />,
    );
  const writes = () => backend.calls.filter((c) => c.cmd === "fileWrite");

  it("a refresh reloads the open file when it has no unsaved changes", async () => {
    const view = renderView({ refreshKey: 0 });
    await openFile(/README\.txt/);
    disk = { text: "# Changed by an agent", version: "v2" };
    rerenderWith(view, 1);
    await vi.waitFor(() => expect(editorText()).toBe("# Changed by an agent"));
    // Saving now expects the reloaded version.
    type("!");
    save();
    await vi.waitFor(() => expect(writes()[0]?.args.expectedVersion).toBe("v2"));
  });

  it("a refresh keeps unsaved changes", async () => {
    const view = renderView({ refreshKey: 0 });
    await openFile(/README\.txt/);
    type("!");
    disk = { text: "# Changed by an agent", version: "v2" };
    rerenderWith(view, 1);
    await new Promise((r) => setTimeout(r, 10));
    expect(editorText()).toBe("# Hello!");
    expect(screen.getByLabelText("Unsaved changes")).toBeInTheDocument();
  });

  it("saving sends the version it loaded, then the one it wrote", async () => {
    backend.handle("fileWrite", () => "v9");
    renderView();
    await openFile(/README\.txt/);
    type("!");
    save();
    await vi.waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0].args.expectedVersion).toBe("v1");
    await vi.waitFor(() =>
      expect(screen.queryByLabelText("Unsaved changes")).not.toBeInTheDocument(),
    );
    type("?");
    save();
    await vi.waitFor(() => expect(writes()).toHaveLength(2));
    expect(writes()[1].args.expectedVersion).toBe("v9");
  });

  it("changed on disk: overwrite saves your version", async () => {
    backend.handle("fileWrite", (_s, _f, _p, _c, expected) => {
      if (expected === "v1") throw new FileChangedError();
      return "v3";
    });
    backend.handle("confirm", () => true);
    renderView();
    await openFile(/README\.txt/);
    type("!");
    save();
    await vi.waitFor(() => expect(writes()).toHaveLength(2));
    expect(backend.calls).toContainEqual({
      cmd: "confirm",
      args: {
        message: "README.txt changed on disk since you opened it. Overwrite it with your version?",
      },
    });
    expect(writes()[1].args).toMatchObject({ contents: "# Hello!", expectedVersion: null });
    await vi.waitFor(() =>
      expect(screen.queryByLabelText("Unsaved changes")).not.toBeInTheDocument(),
    );
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(onError).not.toHaveBeenCalled();
  });

  it("changed on disk: reload discards yours and shows theirs", async () => {
    backend.handle("fileWrite", () => {
      throw new FileChangedError();
    });
    const answers = [false, true]; // don't overwrite; do reload
    backend.handle("confirm", () => answers.shift());
    renderView();
    await openFile(/README\.txt/);
    type("!");
    disk = { text: "# Theirs", version: "v2" };
    save();
    await vi.waitFor(() => expect(editorText()).toBe("# Theirs"));
    expect(backend.calls.filter((c) => c.cmd === "confirm")[1].args.message).toBe(
      "Reload README.txt from disk? Your unsaved changes will be lost.",
    );
    expect(writes()).toHaveLength(1);
    expect(screen.queryByLabelText("Unsaved changes")).not.toBeInTheDocument();
    expect(onError).not.toHaveBeenCalled();
  });

  it("refresh that grows a clean file past the preview cap with an equal prefix makes the editor read-only and save does not call fileWrite", async () => {
    const view = renderView({ refreshKey: 0 });
    await openFile(/README\.txt/);
    // The file grew on disk; the preview still holds the same (unchanged) start.
    backend.handle("filePreview", () => ({
      text: disk.text,
      binary: false,
      truncated: true,
      version: null,
    }));
    rerenderWith(view, 1);
    await vi.waitFor(() =>
      expect(
        screen.getByText(/Read-only: larger than 1 MB; showing the start/),
      ).toBeInTheDocument(),
    );
    expect(screen.getByRole("textbox", { name: "README.txt" })).toHaveAttribute(
      "contenteditable",
      "false",
    );
    expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
    save();
    await new Promise((r) => setTimeout(r, 10));
    expect(writes()).toHaveLength(0);
  });

  it("refresh that turns a clean file lossy or binary with equal text applies that too", async () => {
    const view = renderView({ refreshKey: 0 });
    await openFile(/README\.txt/);
    backend.handle("filePreview", () => ({
      text: disk.text,
      binary: false,
      truncated: false,
      lossy: true,
      version: "v1",
    }));
    rerenderWith(view, 1);
    await vi.waitFor(() =>
      expect(screen.getByText(/Read-only: not UTF-8 text/)).toBeInTheDocument(),
    );
  });

  it("save with a null refreshed version goes through the conflict prompt", async () => {
    backend.handle("fileWrite", () => "v5");
    const answers = [false, false]; // don't overwrite, don't reload
    backend.handle("confirm", () => answers.shift());
    const view = renderView({ refreshKey: 0 });
    await openFile(/README\.txt/);
    // A refresh of the unchanged file comes back with no version.
    backend.handle("filePreview", () => ({ text: disk.text, binary: false, truncated: false }));
    rerenderWith(view, 1);
    await new Promise((r) => setTimeout(r, 10));

    type("!");
    save();
    await vi.waitFor(() =>
      expect(backend.calls.filter((c) => c.cmd === "confirm")).toHaveLength(2),
    );
    expect(backend.calls.find((c) => c.cmd === "confirm")?.args.message).toBe(
      "README.txt changed on disk since you opened it. Overwrite it with your version?",
    );
    expect(writes()).toHaveLength(0);
    expect(screen.getByLabelText("Unsaved changes")).toBeInTheDocument();
  });

  it("save with a null refreshed version overwrites only after the user confirms", async () => {
    backend.handle("fileWrite", () => "v5");
    backend.handle("confirm", () => true);
    const view = renderView({ refreshKey: 0 });
    await openFile(/README\.txt/);
    backend.handle("filePreview", () => ({ text: disk.text, binary: false, truncated: false }));
    rerenderWith(view, 1);
    await new Promise((r) => setTimeout(r, 10));

    type("!");
    save();
    await vi.waitFor(() => expect(writes()).toHaveLength(1));
    expect(backend.calls.filter((c) => c.cmd === "confirm")).toHaveLength(1);
    expect(writes()[0].args).toMatchObject({ contents: "# Hello!", expectedVersion: null });
  });

  it("changed on disk: cancelling both keeps your edits unsaved", async () => {
    backend.handle("fileWrite", () => {
      throw new FileChangedError();
    });
    backend.handle("confirm", () => false);
    renderView();
    await openFile(/README\.txt/);
    type("!");
    save();
    await vi.waitFor(() =>
      expect(backend.calls.filter((c) => c.cmd === "confirm")).toHaveLength(2),
    );
    expect(editorText()).toBe("# Hello!");
    expect(screen.getByLabelText("Unsaved changes")).toBeInTheDocument();
    expect(writes()).toHaveLength(1);
  });
});

describe("line endings", () => {
  it.each([
    ["CRLF", "\r\n"],
    ["LF", "\n"],
  ])("%s: a save keeps the file's line endings, and undo clears the dot", async (_name, eol) => {
    const text = `one${eol}two${eol}`;
    backend.handle("filePreview", () => ({ text, binary: false, truncated: false }));
    renderView();
    await openFile(/README\.txt/);
    type(`three${eol}`);
    expect(screen.getByLabelText("Unsaved changes")).toBeInTheDocument();
    act(() => {
      undo(editor());
    });
    expect(screen.queryByLabelText("Unsaved changes")).not.toBeInTheDocument();
    type(`three${eol}`);
    save();
    await vi.waitFor(() =>
      expect(backend.calls.find((c) => c.cmd === "fileWrite")?.args.contents).toBe(
        `one${eol}two${eol}three${eol}`,
      ),
    );
  });

  it.each([
    ["CRLF", "\r\n"],
    ["LF", "\n"],
  ])("%s: pasted LF text becomes lines, saved with the file's line endings", async (_name, eol) => {
    backend.handle("filePreview", () => ({
      text: `one${eol}two${eol}`,
      binary: false,
      truncated: false,
    }));
    renderView();
    await openFile(/README\.txt/);
    // The clipboard on macOS has LF line ends.
    act(() => {
      const v = editor();
      v.dispatch(v.state.replaceSelection("x\ny\n"));
    });
    expect(editor().state.doc.lines).toBe(5);
    expect(editor().state.doc.line(1).text).toBe("x");
    save();
    await vi.waitFor(() =>
      expect(backend.calls.find((c) => c.cmd === "fileWrite")?.args.contents).toBe(
        `x${eol}y${eol}one${eol}two${eol}`,
      ),
    );
  });
});

it("a folder made read-only while a file is open makes the editor read-only", async () => {
  const view = renderView();
  await openFile(/README\.txt/);
  expect(screen.getByRole("textbox", { name: "README.txt" })).toHaveAttribute(
    "contenteditable",
    "true",
  );
  view.rerender(
    <FilesView
      backend={backend}
      scope={codeScope({ folders: [{ ...codeScope().folders[0], readOnly: true }] })}
      touchedPaths={touched}
      onError={onError}
      onChanged={onChanged}
    />,
  );
  await vi.waitFor(() =>
    expect(screen.getByRole("textbox", { name: "README.txt" })).toHaveAttribute(
      "contenteditable",
      "false",
    ),
  );
});

it("a reload that started before a save doesn't bring the old text back", async () => {
  backend.handle("filePreview", () => ({
    text: "# Hello",
    binary: false,
    truncated: false,
    version: "v1",
  }));
  backend.handle("fileWrite", () => "v2");
  const view = renderView({ refreshKey: 0 });
  await openFile(/README\.txt/);
  const slow = deferred<{ text: string; binary: boolean; truncated: boolean; version: string }>();
  backend.handle("filePreview", () => slow.promise);
  view.rerender(
    <FilesView
      backend={backend}
      scope={codeScope()}
      touchedPaths={touched}
      onError={onError}
      onChanged={onChanged}
      refreshKey={1}
    />,
  );
  type("!");
  save();
  await vi.waitFor(() =>
    expect(screen.queryByLabelText("Unsaved changes")).not.toBeInTheDocument(),
  );
  await act(async () =>
    slow.resolve({ text: "# Hello", binary: false, truncated: false, version: "v1" }),
  );
  expect(editorText()).toBe("# Hello!");
  // The next save still expects the version it wrote.
  type("?");
  save();
  await vi.waitFor(() =>
    expect(backend.calls.filter((c) => c.cmd === "fileWrite")[1]?.args.expectedVersion).toBe("v2"),
  );
});

it("lists unsaved files for the app (e.g. to ask before closing)", async () => {
  const view = renderView();
  await openApp();
  expect(unsavedFiles()).toEqual([]);
  type("x");
  expect(unsavedFiles()).toEqual([{ scopeId: "w1", folderId: "f1", path: "src/app.ts" }]);
  expect(unsavedFiles("other")).toEqual([]);
  view.unmount();
  expect(unsavedFiles()).toEqual([]);
});

it("copies a nested file's absolute and folder-relative paths", async () => {
  renderView();
  await userEvent.click(await screen.findByRole("treeitem", { name: /src/ }));
  const app = await screen.findByRole("treeitem", { name: /app\.ts/ });
  fireEvent.contextMenu(app);
  await userEvent.click(screen.getByRole("menuitem", { name: "Copy path" }));
  expect(writeText).toHaveBeenLastCalledWith("/code/reno-fitness-lab/src/app.ts");
  fireEvent.contextMenu(app);
  await userEvent.click(screen.getByRole("menuitem", { name: "Copy relative path" }));
  expect(writeText).toHaveBeenLastCalledWith("src/app.ts");
});

it("folders copy their paths too", async () => {
  renderView();
  const src = await screen.findByRole("treeitem", { name: /src/ });
  fireEvent.contextMenu(src);
  await userEvent.click(screen.getByRole("menuitem", { name: "Copy path" }));
  expect(writeText).toHaveBeenLastCalledWith("/code/reno-fitness-lab/src");
  fireEvent.contextMenu(src);
  await userEvent.click(screen.getByRole("menuitem", { name: "Copy relative path" }));
  expect(writeText).toHaveBeenLastCalledWith("src");
});

it("a file in a second folder copies a path relative to its own folder", async () => {
  renderView();
  fireEvent.contextMenu(await screen.findByRole("treeitem", { name: /main\.tf/ }));
  await userEvent.click(screen.getByRole("menuitem", { name: "Copy relative path" }));
  expect(writeText).toHaveBeenLastCalledWith("main.tf");
});

it("the open file's header copies its paths", async () => {
  renderView();
  await openApp();
  fireEvent.contextMenu(screen.getByRole("heading", { name: "src/app.ts" }));
  await userEvent.click(screen.getByRole("menuitem", { name: "Copy path" }));
  expect(writeText).toHaveBeenLastCalledWith("/code/reno-fitness-lab/src/app.ts");
  fireEvent.contextMenu(screen.getByRole("heading", { name: "src/app.ts" }));
  await userEvent.click(screen.getByRole("menuitem", { name: "Copy relative path" }));
  expect(writeText).toHaveBeenLastCalledWith("src/app.ts");
});

it("reports a failed copy", async () => {
  writeText.mockRejectedValueOnce(new Error("denied"));
  renderView();
  fireEvent.contextMenu(await screen.findByRole("treeitem", { name: /README\.txt/ }));
  await userEvent.click(screen.getByRole("menuitem", { name: "Copy relative path" }));
  await vi.waitFor(() =>
    expect(onError).toHaveBeenCalledWith("Couldn't copy the path", expect.any(Error)),
  );
});

it("a file's context menu opens in VS Code, reveals, and copies the path", async () => {
  renderView();
  const readme = await screen.findByRole("treeitem", { name: /README\.txt/ });
  fireEvent.contextMenu(readme);
  await userEvent.click(screen.getByRole("menuitem", { name: "Open in VS Code" }));
  expect(backend.calls).toContainEqual({
    cmd: "fileOpenInVscode",
    args: { folderId: "f1", path: "README.txt" },
  });
  fireEvent.contextMenu(readme);
  await userEvent.click(screen.getByRole("menuitem", { name: "Reveal in Finder" }));
  expect(backend.calls).toContainEqual({
    cmd: "revealItemInDir",
    args: { path: "/code/reno-fitness-lab/README.txt" },
  });
  fireEvent.contextMenu(readme);
  await userEvent.click(screen.getByRole("menuitem", { name: "Copy path" }));
  expect(writeText).toHaveBeenCalledWith("/code/reno-fitness-lab/README.txt");
});

it("reports a failed reveal", async () => {
  backend.handle("revealItemInDir", () => {
    throw new Error("nope");
  });
  renderView();
  fireEvent.contextMenu(await screen.findByRole("treeitem", { name: /README\.txt/ }));
  await userEvent.click(screen.getByRole("menuitem", { name: "Reveal in Finder" }));
  await vi.waitFor(() =>
    expect(onError).toHaveBeenCalledWith("Couldn't reveal the file", expect.anything()),
  );
});

it("has no Add folder to workspace button (that lives in Edit workspace)", async () => {
  renderView();
  await screen.findByRole("treeitem", { name: /README\.txt/ });
  expect(screen.queryByRole("button", { name: "Add folder to workspace" })).not.toBeInTheDocument();
});

it("re-lists folders when the refresh key changes (new files appear)", async () => {
  const view = renderView({ refreshKey: 0 });
  await screen.findByRole("treeitem", { name: /README\.txt/ });
  backend.handle("filesList", (folderId, dir) =>
    folderId === "f1" && !dir
      ? [
          { name: "src", relPath: "src", isDir: true, ignored: false },
          { name: "NEW.md", relPath: "NEW.md", isDir: false, ignored: false },
          { name: "README.txt", relPath: "README.txt", isDir: false, ignored: false },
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

it("one click opens a file, a double-click keeps it", async () => {
  const onOpenFile = vi.fn();
  renderView({ onOpenFile });
  const readme = await screen.findByRole("treeitem", { name: /README\.txt/ });
  await userEvent.click(readme);
  expect(onOpenFile).toHaveBeenLastCalledWith(
    { folderId: "f1", path: "README.txt" },
    { pin: false },
  );
  await userEvent.dblClick(readme);
  expect(onOpenFile).toHaveBeenLastCalledWith(
    { folderId: "f1", path: "README.txt" },
    { pin: true },
  );
  // Folders expand; they don't open.
  onOpenFile.mockClear();
  await userEvent.click(screen.getByRole("treeitem", { name: /src/ }));
  expect(onOpenFile).not.toHaveBeenCalled();
});

it("a file that's gone says so in the editor", async () => {
  backend.handle("filePreview", () => {
    throw new Error("No such file or directory");
  });
  renderView();
  await userEvent.click(await screen.findByRole("treeitem", { name: /README\.txt/ }));
  expect(
    await screen.findByText("Can't open README.txt. It may have been moved or deleted."),
  ).toBeInTheDocument();
  expect(screen.getByText("No such file or directory")).toBeInTheDocument();
});

it("a missing folder says so", async () => {
  renderView({
    scope: codeScope({
      folders: [{ id: "f9", path: "/gone/old", name: "old", exists: false }],
    }),
  });
  expect(await screen.findByText("Folder missing")).toBeInTheDocument();
});
