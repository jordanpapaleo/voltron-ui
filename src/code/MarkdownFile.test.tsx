// The Editor opens .md/.markdown files in the shared MarkdownEditor (lazy, from
// the `markdown` entry): rendered by default, with the mode toggle in its
// header. Every Editor behaviour holds: ⌘S with the version check and the
// conflict flow, the unsaved dot and registry, refresh reloads, CRLF,
// read-only reasons and the path menu.
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Editor } from "@tiptap/core";
import { useState } from "react";
import { codeScope, type FakeCodeBackend, fakeCodeBackend } from "../test/fake-code-backend";
import { FileChangedError } from "./backend";
import { type EditorFile, FileEditorView, type FileEditorViewProps } from "./FileEditor";
import { isMarkdownPath, type MarkdownFileMode } from "./markdown-file";
import { unsavedFiles } from "./unsaved";

vi.mock("mermaid", () => ({
  default: { initialize: vi.fn(), render: vi.fn().mockResolvedValue({ svg: "<svg></svg>" }) },
}));

let backend: FakeCodeBackend;
let disk: { text: string; version: string };
const onChanged = vi.fn();
const onError = vi.fn();

beforeEach(() => {
  backend = fakeCodeBackend();
  disk = { text: "# Hello\n\nSome *notes*.\n", version: "v1" };
  backend.handle("filePreview", () => ({
    text: disk.text,
    binary: false,
    truncated: false,
    version: disk.version,
  }));
  onChanged.mockReset();
  onError.mockReset();
});

const README: EditorFile = { folderId: "f1", path: "docs/README.md" };

/** The Editor as the tool wires it: the tab keeps the mode. */
function View({
  file = README,
  initialMode,
  ...props
}: Partial<FileEditorViewProps> & { file?: EditorFile; initialMode?: MarkdownFileMode }) {
  const [mode, setMode] = useState<MarkdownFileMode | undefined>(initialMode);
  return (
    <FileEditorView
      backend={backend}
      scope={codeScope()}
      file={file}
      onError={onError}
      onChanged={onChanged}
      markdownMode={mode}
      onMarkdownModeChange={setMode}
      {...props}
    />
  );
}

const writes = () => backend.calls.filter((c) => c.cmd === "fileWrite");

/** The rendered editor once the lazy entry has loaded. */
async function richEditor(): Promise<Editor> {
  const box = await screen.findByRole("textbox", { name: README.path }, { timeout: 4000 });
  let node: Node | null = box;
  while (node) {
    const key = Object.keys(node).find((k) => k.startsWith("__reactFiber$"));
    if (key) {
      let fiber: Fiber | null | undefined = (node as unknown as Record<string, Fiber | undefined>)[
        key
      ];
      while (fiber) {
        const editor = fiber.memoizedProps?.editor;
        if (editor?.view) return editor;
        fiber = fiber.return;
      }
    }
    node = node.parentNode;
  }
  throw new Error("no rich editor");
}
interface Fiber {
  return: Fiber | null;
  memoizedProps?: { editor?: Editor };
}

function typeAtEnd(editor: Editor, text: string) {
  act(() => {
    editor.view.dispatch(editor.state.tr.insertText(text, editor.state.doc.content.size - 1));
  });
}
const save = () =>
  fireEvent.keyDown(screen.getByRole("textbox", { name: README.path }), {
    key: "s",
    metaKey: true,
  });

it("knows markdown files by extension", () => {
  expect(isMarkdownPath("README.md")).toBe(true);
  expect(isMarkdownPath("docs/Guide.MARKDOWN")).toBe(true);
  expect(isMarkdownPath("notes.txt")).toBe(false);
  expect(isMarkdownPath("md")).toBe(false);
});

it("opens a .md file rendered, with the mode toggle in the header", async () => {
  render(<View />);
  const editor = await richEditor();
  expect(editor.view.dom.querySelector("h1")).toHaveTextContent("Hello");
  const group = screen.getByRole("group", { name: "Editor mode" });
  expect(group.closest("header")).not.toBeNull();
  expect(screen.getByRole("button", { name: "Rich text" })).toHaveAttribute("aria-pressed", "true");
  expect(document.querySelector(".cm-editor")).toBeNull();
  expect(screen.queryByLabelText("Unsaved changes")).not.toBeInTheDocument();
});

it("switches to the source and back, keeping the text and the mode in the tab", async () => {
  const onMarkdownModeChange = vi.fn();
  const view = render(<View onMarkdownModeChange={onMarkdownModeChange} />);
  await richEditor();
  fireEvent.click(screen.getByRole("button", { name: "Markdown" }));
  expect(onMarkdownModeChange).toHaveBeenCalledWith("source");
  view.rerender(<View initialMode="source" />);
  view.unmount();
  render(<View initialMode="source" />);
  const box = await screen.findByRole("textbox", { name: "Markdown source" }, { timeout: 4000 });
  expect(box).toHaveValue(disk.text);
});

it("⌘S saves an edit with the loaded version, clears the dot and refreshes", async () => {
  backend.handle("fileWrite", () => "v2");
  render(<View />);
  const editor = await richEditor();
  typeAtEnd(editor, "!");
  expect(await screen.findByLabelText("Unsaved changes")).toBeInTheDocument();
  expect(unsavedFiles("w1")).toContainEqual({
    scopeId: "w1",
    folderId: "f1",
    path: README.path,
  });
  save();
  await waitFor(() => expect(writes()).toHaveLength(1));
  expect(writes()[0].args).toMatchObject({
    path: README.path,
    contents: "# Hello\n\nSome *notes*.!\n",
    expectedVersion: "v1",
  });
  await waitFor(() => expect(screen.queryByLabelText("Unsaved changes")).not.toBeInTheDocument());
  expect(onChanged).toHaveBeenCalledTimes(1);
  expect(unsavedFiles("w1")).toEqual([]);
});

it("does not write an untouched file, and a source edit keeps CRLF and the other bytes", async () => {
  disk = { text: "* one\r\n* two\r\n", version: "v1" };
  render(<View initialMode="source" />);
  const box = await screen.findByRole("textbox", { name: "Markdown source" }, { timeout: 4000 });
  fireEvent.keyDown(box, { key: "s", metaKey: true });
  await new Promise((r) => setTimeout(r, 10));
  expect(writes()).toHaveLength(0);
  fireEvent.change(box, { target: { value: "* one\n* two\n* three\n" } });
  fireEvent.keyDown(box, { key: "s", metaKey: true });
  await waitFor(() => expect(writes()).toHaveLength(1));
  expect(writes()[0].args.contents).toBe("* one\r\n* two\r\n* three\r\n");
});

it("a refresh reloads a clean file, and undo does not bring the old text back", async () => {
  const view = render(<View refreshKey={0} />);
  const editor = await richEditor();
  disk = { text: "# Changed by an agent\n", version: "v2" };
  view.rerender(<View refreshKey={1} />);
  await waitFor(() => expect(editor.view.dom).toHaveTextContent("Changed by an agent"));
  act(() => {
    editor.commands.undo();
  });
  expect(editor.view.dom).toHaveTextContent("Changed by an agent");
  expect(screen.queryByLabelText("Unsaved changes")).not.toBeInTheDocument();
});

it("a refresh keeps unsaved edits", async () => {
  const view = render(<View refreshKey={0} />);
  const editor = await richEditor();
  typeAtEnd(editor, "!");
  disk = { text: "# Changed by an agent\n", version: "v2" };
  view.rerender(<View refreshKey={1} />);
  await new Promise((r) => setTimeout(r, 10));
  expect(editor.view.dom).toHaveTextContent("notes.!");
  expect(screen.getByLabelText("Unsaved changes")).toBeInTheDocument();
});

it("changed on disk: overwrite, or reload theirs", async () => {
  backend.handle("fileWrite", (_s, _f, _p, _c, expected) => {
    if (expected === "v1") throw new FileChangedError();
    return "v3";
  });
  backend.handle("confirm", () => true);
  render(<View />);
  const editor = await richEditor();
  typeAtEnd(editor, "!");
  save();
  await waitFor(() => expect(writes()).toHaveLength(2));
  expect(writes()[1].args).toMatchObject({ expectedVersion: null });
  expect(writes()[1].args.contents).toContain("notes*.!");

  // Reload: don't overwrite, do reload.
  const answers = [false, true];
  backend.handle("confirm", () => answers.shift());
  backend.handle("fileWrite", () => {
    throw new FileChangedError();
  });
  typeAtEnd(editor, "?");
  disk = { text: "# Theirs\n", version: "v4" };
  save();
  await waitFor(() => expect(editor.view.dom).toHaveTextContent("Theirs"));
  expect(screen.queryByLabelText("Unsaved changes")).not.toBeInTheDocument();
  expect(onError).not.toHaveBeenCalled();
});

it("a file in a read-only folder opens read-only and says why", async () => {
  render(<View scope={codeScope({ folders: [{ ...codeScope().folders[0], readOnly: true }] })} />);
  const editor = await richEditor();
  expect(editor.isEditable).toBe(false);
  expect(screen.getByText(/Read-only: this folder is read-only/)).toBeInTheDocument();
});

it("opens links through the backend's opener, never in the page", async () => {
  disk = { text: "[site](https://example.com)\n", version: "v1" };
  render(<View />);
  const editor = await richEditor();
  const anchor = editor.view.dom.querySelector("a");
  if (!anchor) throw new Error("no link");
  const event = new MouseEvent("click", { bubbles: true, cancelable: true, metaKey: true });
  act(() => {
    anchor.dispatchEvent(event);
  });
  expect(event.defaultPrevented).toBe(true);
  expect(backend.calls).toContainEqual({ cmd: "openUrl", args: { url: "https://example.com" } });
});

it("shows images relative to the file's folder through the backend, leaving the markdown alone", async () => {
  disk = { text: "![shot](img/a.png) ![remote](https://x.test/b.png)\n", version: "v1" };
  backend.fileAssetUrl = (path: string) => `asset://localhost${path}`;
  render(<View />);
  const editor = await richEditor();
  await waitFor(() => expect(editor.view.dom.querySelectorAll("img")).toHaveLength(2));
  const [local, remote] = [...editor.view.dom.querySelectorAll("img")];
  expect(local).toHaveAttribute("src", "asset://localhost/code/reno-fitness-lab/docs/img/a.png");
  expect(remote).toHaveAttribute("src", "https://x.test/b.png");
});

it("leaves non-markdown files in the code editor", async () => {
  render(<View file={{ folderId: "f1", path: "notes.txt" }} />);
  await waitFor(() => expect(document.querySelector(".cm-editor")).not.toBeNull());
  expect(screen.queryByRole("group", { name: "Editor mode" })).not.toBeInTheDocument();
});
