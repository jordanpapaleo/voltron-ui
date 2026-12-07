import { confirmDiscardUnsaved, setUnsavedFile, unsavedFiles } from "./unsaved";

afterEach(() => {
  setUnsavedFile("a", null);
  setUnsavedFile("b", null);
});

it("with nothing unsaved, doesn't ask", async () => {
  const confirm = vi.fn(async () => false);
  await expect(confirmDiscardUnsaved(confirm)).resolves.toBe(true);
  expect(confirm).not.toHaveBeenCalled();
});

it("asks about one file by path, and several by count", async () => {
  const confirm = vi.fn(async () => true);
  setUnsavedFile("a", { scopeId: "w1", folderId: "f1", path: "src/a.ts" });
  await expect(confirmDiscardUnsaved(confirm)).resolves.toBe(true);
  expect(confirm).toHaveBeenLastCalledWith("Discard unsaved changes to src/a.ts?");
  setUnsavedFile("b", { scopeId: "w2", folderId: "f9", path: "b.md" });
  await confirmDiscardUnsaved(confirm);
  expect(confirm).toHaveBeenLastCalledWith("Discard unsaved changes to 2 files (src/a.ts, b.md)?");
});

it("can ask about one scope only", async () => {
  const confirm = vi.fn(async () => false);
  setUnsavedFile("a", { scopeId: "w1", folderId: "f1", path: "src/a.ts" });
  await expect(confirmDiscardUnsaved(confirm, "w2")).resolves.toBe(true);
  await expect(confirmDiscardUnsaved(confirm, "w1")).resolves.toBe(false);
  expect(unsavedFiles("w1")).toHaveLength(1);
});

it("unsavedFiles filters by folder", async () => {
  setUnsavedFile("a", { scopeId: "w1", folderId: "f1", path: "src/a.ts" });
  setUnsavedFile("b", { scopeId: "w1", folderId: "f2", path: "main.tf" });
  expect(unsavedFiles("w1", { folderIds: ["f2"] })).toEqual([
    { scopeId: "w1", folderId: "f2", path: "main.tf" },
  ]);
  expect(unsavedFiles("w1", { folderIds: [] })).toEqual([]);
  // Removing folder f2 asks only about its file.
  const confirm = vi.fn(async () => false);
  await expect(confirmDiscardUnsaved(confirm, "w1", { folderIds: ["f2"] })).resolves.toBe(false);
  expect(confirm).toHaveBeenCalledWith("Discard unsaved changes to main.tf?");
  await expect(confirmDiscardUnsaved(confirm, "w1", { folderIds: ["f9"] })).resolves.toBe(true);
});
