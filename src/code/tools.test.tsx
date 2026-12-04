import { act, render, screen } from "@testing-library/react";
import { Dock } from "../dock/Dock";
import { createDock } from "../dock/dock-store";
import { emptyDock } from "../dock/model";
import {
  codeScope,
  deferred,
  type FakeCodeBackend,
  fakeCodeBackend,
  unsigned,
} from "../test/fake-code-backend";
import type { ToolDefinition } from "../tools/tool";
import type { CodeScope, Entry, FolderChangesView, GhStatus } from "./backend";
import { changesTool, filesTool, prTool } from "./tools";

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
