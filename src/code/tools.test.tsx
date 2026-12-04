import { EditorView } from "@codemirror/view";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Dock } from "../dock/Dock";
import { createDock, type DockStore } from "../dock/dock-store";
import { type DockState, emptyDock, groupIds } from "../dock/model";
import {
  codeScope,
  deferred,
  type FakeCodeBackend,
  fakeCodeBackend,
  fakeTodoBackend,
  todo,
  unsigned,
} from "../test/fake-code-backend";
import type { ToolDefinition } from "../tools/tool";
import type { CodeScope, Entry, FolderChangesView, GhStatus, Todo } from "./backend";
import { editorTabData } from "./editor-placement";
import { changesTool, editorTool, filesTool, prTool, todoTool } from "./tools";

let backend: FakeCodeBackend;
beforeEach(() => {
  localStorage.clear();
  backend = fakeCodeBackend();
});

function mount(tool: ToolDefinition) {
  const dock = createDock({ storageKey: `code-${tool.id}`, initial: emptyDock("main") });
  const view = render(<Dock dock={dock} tools={[tool]} />);
  act(() => {
    dock.openTool(tool);
  });
  return {
    dock,
    ...view,
    swap: (next: ToolDefinition) => view.rerender(<Dock dock={dock} tools={[next]} />),
  };
}

const otherScope: CodeScope = {
  id: "w2",
  folders: [{ id: "g1", path: "/code/other", name: "other", exists: true }],
};

const folderChanges = (folderId: string, name: string): FolderChangesView[] => [
  {
    folderId,
    name,
    path: `/code/${name}`,
    signing: unsigned,
    changes: { isRepo: true, branch: "main", ahead: 0, files: [] },
  },
];

it("defines Files, Changes and PR as single-tab tools", () => {
  const common = { backend, scope: codeScope() };
  expect(filesTool(common)).toMatchObject({ id: "files", label: "Files" });
  expect(changesTool(common)).toMatchObject({ id: "changes", label: "Changes" });
  expect(prTool(common)).toMatchObject({ id: "pr", label: "PR" });
  for (const t of [filesTool(common), changesTool(common), prTool(common)])
    expect(t.multiple).toBeFalsy();
});

describe.each([
  ["Files", filesTool],
  ["Changes", changesTool],
  ["PR", prTool],
] as const)("%s", (label, make) => {
  it("shows the empty message without a workspace", () => {
    mount(make({ backend, scope: null }));
    expect(screen.getByText(`Pick a workspace to use ${label}.`)).toBeInTheDocument();
    expect(backend.calls).toEqual([]);
  });
});

it("Changes shows the app's badge on its tab", () => {
  mount(changesTool({ backend, scope: codeScope(), badge: "+3" }));
  expect(screen.getByText("+3")).toBeInTheDocument();
});

describe("switching scope never shows the previous workspace's data", () => {
  it("Files", async () => {
    const late = deferred<Entry[]>();
    backend.handle("filesList", (folderId) =>
      folderId === "f1"
        ? late.promise
        : folderId === "g1"
          ? [{ name: "new.ts", relPath: "new.ts", isDir: false, ignored: false }]
          : [],
    );
    const one = codeScope({ folders: [codeScope().folders[0]] });
    const { swap } = mount(filesTool({ backend, scope: one }));
    swap(filesTool({ backend, scope: otherScope }));
    expect(await screen.findByRole("treeitem", { name: /new\.ts/ })).toBeInTheDocument();
    await act(async () =>
      late.resolve([{ name: "old.ts", relPath: "old.ts", isDir: false, ignored: false }]),
    );
    expect(screen.queryByText("old.ts")).not.toBeInTheDocument();
    expect(screen.queryByText("reno-fitness-lab")).not.toBeInTheDocument();
  });

  it("Changes", async () => {
    const late = deferred<FolderChangesView[]>();
    backend.handle("gitChanges", (scopeId) =>
      scopeId === "w1" ? late.promise : folderChanges("g1", "other"),
    );
    const { swap } = mount(changesTool({ backend, scope: codeScope() }));
    swap(changesTool({ backend, scope: otherScope }));
    expect(await screen.findByRole("region", { name: "other" })).toBeInTheDocument();
    await act(async () => late.resolve(folderChanges("f1", "reno-fitness-lab")));
    expect(screen.queryByRole("region", { name: "reno-fitness-lab" })).not.toBeInTheDocument();
  });

  it("PR", async () => {
    const late = deferred<GhStatus>();
    const status = (reason: string): GhStatus => ({
      installed: true,
      host: null,
      loggedIn: false,
      repo: null,
      reason,
      knownHost: true,
    });
    backend.handle("ghStatus", (folderId) =>
      folderId === "f1" ? late.promise : status("Other has no remote"),
    );
    const { swap } = mount(prTool({ backend, scope: codeScope() }));
    swap(prTool({ backend, scope: otherScope }));
    expect(await screen.findByText("Other has no remote")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "reno-fitness-lab" })).not.toBeInTheDocument();
    await act(async () => late.resolve(status("First has no remote")));
    expect(screen.queryByText("First has no remote")).not.toBeInTheDocument();
    expect(screen.getByText("Other has no remote")).toBeInTheDocument();
  });
});

describe("To do", () => {
  it("is a single-tab tool with its own id and label", () => {
    const tool = todoTool({ backend: fakeTodoBackend(), scope: codeScope() });
    expect(tool).toMatchObject({ id: "todo", label: "To do" });
    expect(tool.multiple).toBeFalsy();
    expect(
      todoTool({ backend: fakeTodoBackend(), scope: null, id: "t", label: "Tasks" }),
    ).toMatchObject({ id: "t", label: "Tasks" });
  });

  it("shows the empty message without a workspace", () => {
    const todos = fakeTodoBackend();
    mount(todoTool({ backend: todos, scope: null }));
    expect(screen.getByText("Pick a workspace to use To do.")).toBeInTheDocument();
    expect(todos.calls).toEqual([]);
  });

  it("counts open items on its tab", () => {
    const { swap } = mount(
      todoTool({ backend: fakeTodoBackend(), scope: codeScope(), openCount: 2 }),
    );
    const tab = screen.getByRole("tab", { name: "To do, 2 open" });
    expect(tab).toHaveTextContent("2");
    swap(todoTool({ backend: fakeTodoBackend(), scope: codeScope(), openCount: 0 }));
    expect(screen.getByRole("tab", { name: /^To do/ })).not.toHaveTextContent(/\d/);
  });

  it("switching scope never shows the previous workspace's items", async () => {
    const todos = fakeTodoBackend();
    const late = deferred<Todo[]>();
    todos.handle("todosList", (scopeId) =>
      scopeId === "w1" ? late.promise : [todo({ id: "o1", title: "Other workspace item" })],
    );
    const { swap } = mount(todoTool({ backend: todos, scope: codeScope() }));
    swap(todoTool({ backend: todos, scope: otherScope }));
    expect(
      await screen.findByRole("listitem", { name: "Other workspace item" }),
    ).toBeInTheDocument();
    await act(async () => late.resolve([todo({ title: "First workspace item" })]));
    expect(screen.queryByText("First workspace item")).not.toBeInTheDocument();
  });
});

describe("Files and Editor", () => {
  const scope = codeScope({ folders: [codeScope().folders[0]] });
  beforeEach(() => {
    backend.handle("filesList", (_f, dir) =>
      dir
        ? [{ name: "app.ts", relPath: "src/app.ts", isDir: false, ignored: false }]
        : [
            { name: "src", relPath: "src", isDir: true, ignored: false },
            { name: "a.txt", relPath: "a.txt", isDir: false, ignored: false },
            { name: "b.txt", relPath: "b.txt", isDir: false, ignored: false },
          ],
    );
    backend.handle("filePreview", (_f, path) => ({
      text: `# ${path}`,
      binary: false,
      truncated: false,
    }));
  });

  function mountBoth(initial?: DockState) {
    const tools = [filesTool({ backend, scope }), editorTool({ backend, scope })];
    const dock = createDock({ storageKey: "code-split", initial: initial ?? emptyDock("main") });
    render(<Dock dock={dock} tools={tools} />);
    if (!initial)
      act(() => {
        dock.openTool(tools[0]);
      });
    return dock;
  }
  const editorTabs = (dock: DockStore) =>
    Object.values(dock.getState().groups)
      .flatMap((g) => g.tabs)
      .filter((t) => t.tool === "editor");
  const click = async (name: RegExp) =>
    userEvent.click(await screen.findByRole("treeitem", { name }));
  const editorText = () =>
    (
      EditorView.findFromDOM(document.querySelector(".cm-editor") as HTMLElement) as EditorView
    ).state.doc.toString();
  const typeInEditor = async () => {
    const dom = await vi.waitFor(() => {
      const el = document.querySelector(".cm-editor");
      if (!el) throw new Error("no editor");
      return el as HTMLElement;
    });
    const view = EditorView.findFromDOM(dom) as EditorView;
    act(() => view.dispatch({ changes: { from: 0, insert: "x" } }));
  };

  it("the first click opens an Editor split right of the tree, as a preview tab", async () => {
    const dock = mountBoth();
    await click(/a\.txt/);
    const groups = groupIds(dock.getState());
    expect(groups).toHaveLength(2);
    expect(dock.getState().layout.root).toMatchObject({ type: "split", direction: "row" });
    const [tree, editor] = groups;
    expect(dock.getState().groups[tree].tabs.map((t) => t.tool)).toEqual(["files"]);
    expect(dock.getState().groups[editor].tabs[0].data).toEqual({
      scopeId: "w1",
      folderId: "f1",
      path: "a.txt",
      preview: true,
    });
    const tab = await screen.findByRole("tab", { name: "a.txt" });
    expect(tab).toHaveAttribute("data-preview", "true");
    await vi.waitFor(() => expect(editorText()).toBe("# a.txt"));
  });

  it("the next click replaces the preview tab", async () => {
    const dock = mountBoth();
    await click(/a\.txt/);
    const [first] = editorTabs(dock);
    await click(/b\.txt/);
    expect(editorTabs(dock).map((t) => t.id)).toEqual([first.id]);
    expect(await screen.findByRole("tab", { name: "b.txt" })).toBeInTheDocument();
    await vi.waitFor(() => expect(editorText()).toBe("# b.txt"));
  });

  it("editing keeps the tab, so the next click opens a new preview", async () => {
    const dock = mountBoth();
    await click(/a\.txt/);
    await typeInEditor();
    await vi.waitFor(() =>
      expect(screen.getByRole("tab", { name: /a\.txt/ })).not.toHaveAttribute("data-preview"),
    );
    await click(/b\.txt/);
    expect(editorTabs(dock).map((t) => editorTabData(t.data))).toEqual([
      { scopeId: "w1", folderId: "f1", path: "a.txt", preview: false },
      { scopeId: "w1", folderId: "f1", path: "b.txt", preview: true },
    ]);
  });

  it("a double-click keeps the file, in the tree or on the tab", async () => {
    const dock = mountBoth();
    await userEvent.dblClick(await screen.findByRole("treeitem", { name: /a\.txt/ }));
    expect(editorTabData(editorTabs(dock)[0].data)?.preview).toBe(false);
    await click(/b\.txt/);
    const tab = await screen.findByRole("tab", { name: "b.txt" });
    expect(tab).toHaveAttribute("data-preview", "true");
    await userEvent.dblClick(tab);
    await vi.waitFor(() =>
      expect(screen.getByRole("tab", { name: "b.txt" })).not.toHaveAttribute("data-preview"),
    );
    expect(editorTabs(dock)).toHaveLength(2);
  });

  it("clicking a file that's already open focuses its tab", async () => {
    const dock = mountBoth();
    await userEvent.dblClick(await screen.findByRole("treeitem", { name: /a\.txt/ }));
    await click(/b\.txt/);
    await click(/a\.txt/);
    expect(editorTabs(dock)).toHaveLength(2);
    const group = Object.values(dock.getState().groups).find((g) =>
      g.tabs.some((t) => t.tool === "editor"),
    );
    const active = group?.tabs.find((t) => t.id === group.activeTabId);
    expect(editorTabData(active?.data)?.path).toBe("a.txt");
  });

  it("files go to the last-used Editor window", async () => {
    const dock = mountBoth();
    await userEvent.dblClick(await screen.findByRole("treeitem", { name: /a\.txt/ }));
    await userEvent.dblClick(screen.getByRole("treeitem", { name: /b\.txt/ }));
    // Split b.txt into its own Editor window, then use the first one again.
    const [a, b] = editorTabs(dock);
    act(() => dock.splitTab(b.id, "bottom"));
    const groupOf = (tabId: string) =>
      Object.entries(dock.getState().groups).find(([, g]) =>
        g.tabs.some((t) => t.id === tabId),
      )?.[0];
    const aGroup = groupOf(a.id) as string;
    const bGroup = groupOf(b.id) as string;
    act(() => dock.activateGroup(aGroup));
    await click(/src/);
    await click(/app\.ts/);
    expect(
      groupOf(
        editorTabs(dock).find((t) => editorTabData(t.data)?.path === "src/app.ts")?.id as string,
      ),
    ).toBe(aGroup);
    act(() => dock.activateGroup(bGroup));
    await click(/a\.txt/); // already open: focused where it is
    expect(groupOf(a.id)).toBe(aGroup);
  });

  it("a tab with unsaved edits shows a dot, and closing it asks", async () => {
    let answer = false;
    backend.handle("confirm", () => answer);
    const dock = mountBoth();
    await click(/a\.txt/);
    await typeInEditor();
    const tab = await screen.findByRole("tab", { name: /a\.txt/ });
    expect(within(tab).getByLabelText("Unsaved changes")).toBeInTheDocument();
    screen.getByRole("button", { name: "Close a.txt" }).click();
    await vi.waitFor(() =>
      expect(backend.calls).toContainEqual({
        cmd: "confirm",
        args: { message: "Discard unsaved changes to a.txt?" },
      }),
    );
    expect(editorTabs(dock)).toHaveLength(1);
    answer = true;
    screen.getByRole("button", { name: "Close a.txt" }).click();
    await vi.waitFor(() => expect(editorTabs(dock)).toHaveLength(0));
  });

  it("closing an Editor window with several unsaved tabs asks once", async () => {
    let answer = false;
    backend.handle("confirm", () => answer);
    const dock = mountBoth();
    await userEvent.dblClick(await screen.findByRole("treeitem", { name: /a\.txt/ }));
    await userEvent.dblClick(screen.getByRole("treeitem", { name: /b\.txt/ }));
    await vi.waitFor(() => expect(document.querySelectorAll(".cm-editor")).toHaveLength(2));
    for (const dom of document.querySelectorAll(".cm-editor")) {
      const view = EditorView.findFromDOM(dom as HTMLElement) as EditorView;
      act(() => view.dispatch({ changes: { from: 0, insert: "x" } }));
    }
    const editorGroup = screen.getAllByRole("region")[1];
    await userEvent.click(within(editorGroup).getByRole("button", { name: "Close group" }));
    await vi.waitFor(() =>
      expect(backend.calls.filter((c) => c.cmd === "confirm")).toEqual([
        { cmd: "confirm", args: { message: "Discard unsaved changes to 2 files (a.txt, b.txt)?" } },
      ]),
    );
    expect(editorTabs(dock)).toHaveLength(2);
    answer = true;
    await userEvent.click(within(editorGroup).getByRole("button", { name: "Close group" }));
    await vi.waitFor(() => expect(editorTabs(dock)).toHaveLength(0));
  });

  it("an editor that goes away while its tab stays leaves nothing marked unsaved", async () => {
    const saved: DockState = {
      layout: { root: { type: "pane", id: "main" }, activeId: "main", maximizedId: null },
      groups: {
        main: {
          tabs: [
            { id: "e1", tool: "editor", data: { scopeId: "w1", folderId: "f1", path: "a.txt" } },
          ],
          activeTabId: "e1",
        },
      },
    };
    const dock = createDock({ storageKey: "code-unmount", initial: saved });
    const view = render(<Dock dock={dock} tools={[editorTool({ backend, scope })]} />);
    await typeInEditor();
    expect(screen.getAllByLabelText("Unsaved changes").length).toBeGreaterThan(0);
    view.rerender(<Dock dock={dock} tools={[editorTool({ backend, scope: null })]} />);
    expect(screen.queryByLabelText("Unsaved changes")).not.toBeInTheDocument();
    screen.getByRole("button", { name: "Close a.txt" }).click();
    await vi.waitFor(() => expect(editorTabs(dock)).toHaveLength(0));
    expect(backend.calls.some((c) => c.cmd === "confirm")).toBe(false);
  });

  it("a dirty preview is never replaced", async () => {
    const dock = mountBoth();
    await click(/a\.txt/);
    await typeInEditor();
    await click(/b\.txt/);
    expect(editorTabs(dock).map((t) => editorTabData(t.data)?.path)).toEqual(["a.txt", "b.txt"]);
  });

  it("a markdown file opens rendered, and its tab remembers the source view", async () => {
    backend.handle("filesList", () => [
      { name: "notes.md", relPath: "notes.md", isDir: false, ignored: false },
    ]);
    const dock = mountBoth();
    await click(/notes\.md/);
    const markdown = await screen.findByRole("button", { name: "Markdown" }, { timeout: 4000 });
    expect(screen.getByRole("button", { name: "Rich text" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await userEvent.click(markdown);
    await vi.waitFor(() =>
      expect(editorTabData(editorTabs(dock)[0]?.data)?.markdownMode).toBe("source"),
    );
    expect(await screen.findByRole("textbox", { name: "Markdown source" })).toHaveValue(
      "# notes.md",
    );
  });

  it("closing Files leaves open files open", async () => {
    const dock = mountBoth();
    await click(/a\.txt/);
    screen.getByRole("button", { name: "Close Files" }).click();
    await vi.waitFor(() =>
      expect(
        Object.values(dock.getState().groups).flatMap((g) => g.tabs.map((t) => t.tool)),
      ).toEqual(["editor"]),
    );
    expect(screen.getByRole("tab", { name: "a.txt" })).toBeInTheDocument();
  });

  it("Editor tabs reopen from saved data; a missing file says so", async () => {
    backend.handle("filePreview", (_f, path) => {
      if (path === "gone.md") throw new Error("No such file or directory");
      return { text: `# ${path}`, binary: false, truncated: false };
    });
    const saved: DockState = {
      layout: { root: { type: "pane", id: "main" }, activeId: "main", maximizedId: null },
      groups: {
        main: {
          tabs: [
            { id: "e1", tool: "editor", data: { scopeId: "w1", folderId: "f1", path: "a.txt" } },
            { id: "e2", tool: "editor", data: { scopeId: "w1", folderId: "f1", path: "gone.md" } },
          ],
          activeTabId: "e2",
        },
      },
    };
    mountBoth(saved);
    expect(
      await screen.findByText("Can't open gone.md. It may have been moved or deleted."),
    ).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "a.txt" })).toBeInTheDocument();
  });

  it("an Editor opened from + says to open a file from Files", () => {
    const tool = editorTool({ backend, scope });
    mount(tool);
    expect(screen.getByText("Open a file from Files.")).toBeInTheDocument();
    expect(tool).toMatchObject({ id: "editor", label: "Editor", multiple: true });
  });

  it("an Editor without a workspace says to pick one", () => {
    mount(editorTool({ backend, scope: null }));
    expect(screen.getByText("Pick a workspace to use Editor.")).toBeInTheDocument();
  });

  it("a one-click open reuses an empty Editor tab", async () => {
    const dock = mountBoth();
    act(() => {
      dock.openTool({ id: "editor", multiple: true });
    });
    act(() => {
      dock.activateTab(dock.getState().groups.main.tabs[0].id);
    });
    await click(/a\.txt/);
    expect(editorTabs(dock).map((t) => editorTabData(t.data)?.path)).toEqual(["a.txt"]);
  });
});
