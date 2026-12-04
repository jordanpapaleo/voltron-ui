import { createDock } from "../dock/dock-store";
import { emptyDock, groupIds } from "../dock/model";
import { editorTabData, openInEditor } from "./editor-placement";

beforeEach(() => localStorage.clear());
const make = () => createDock({ storageKey: "placement", initial: emptyDock("main") });
const file = (path: string) => ({ folderId: "f1", path });
const editors = (dock: ReturnType<typeof make>) =>
  Object.values(dock.getState().groups)
    .flatMap((g) => g.tabs)
    .filter((t) => t.tool === "editor")
    .map((t) => editorTabData(t.data));

it("with no tree tab given, the first Editor opens in the active window", () => {
  const dock = make();
  openInEditor(dock, "w1", file("a.md"));
  expect(groupIds(dock.getState())).toEqual(["main"]);
  expect(editors(dock)).toEqual([{ scopeId: "w1", folderId: "f1", path: "a.md", preview: true }]);
});

it("never replaces a dirty preview tab", () => {
  const dock = make();
  const first = openInEditor(dock, "w1", file("a.md"));
  openInEditor(dock, "w1", file("b.md"), { isDirty: (id) => id === first });
  expect(editors(dock).map((d) => d?.path)).toEqual(["a.md", "b.md"]);
});

it("the same path in another workspace or folder is another file", () => {
  const dock = make();
  openInEditor(dock, "w1", file("a.md"), { pin: true });
  openInEditor(dock, "w2", file("a.md"), { pin: true });
  openInEditor(dock, "w1", { folderId: "f2", path: "a.md" }, { pin: true });
  expect(editors(dock)).toHaveLength(3);
});

it("uses its own Editor tool id", () => {
  const dock = make();
  openInEditor(dock, "w1", file("a.md"), { editorToolId: "code-editor" });
  expect(dock.getState().groups.main.tabs[0].tool).toBe("code-editor");
});

it("keeps a markdown file's view mode in the tab data, and drops a bad one", () => {
  expect(
    editorTabData({ scopeId: "w", folderId: "f", path: "a.md", markdownMode: "source" }),
  ).toMatchObject({ markdownMode: "source" });
  expect(
    editorTabData({ scopeId: "w", folderId: "f", path: "a.md", markdownMode: "wysiwyg" }),
  ).not.toHaveProperty("markdownMode");
});

it("reads only well-formed tab data", () => {
  expect(editorTabData(undefined)).toBeNull();
  expect(editorTabData({ path: "a" })).toBeNull();
  expect(editorTabData({ scopeId: "w", folderId: "f", path: "a" })).toEqual({
    scopeId: "w",
    folderId: "f",
    path: "a",
    preview: false,
  });
});
