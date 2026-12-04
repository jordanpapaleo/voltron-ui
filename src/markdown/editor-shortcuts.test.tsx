import { act, fireEvent, render, screen } from "@testing-library/react";
import type { Editor } from "@tiptap/core";
import { createRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyEditorShortcut,
  EDITOR_SHORTCUTS,
  installEditorShortcutListener,
  matchEditorShortcut,
  wrapMarkdownSelection,
} from "./editor-shortcuts";
import { MarkdownEditor, type MarkdownEditorHandle } from "./MarkdownEditor";

function selectText(editor: Editor, needle: string) {
  let from = -1;
  editor.state.doc.descendants((node, pos) => {
    if (from === -1 && node.isText && node.text?.includes(needle)) {
      from = pos + (node.text.indexOf(needle) ?? 0);
    }
  });
  editor.commands.setTextSelection({ from, to: from + needle.length });
}

function press(target: Element, init: KeyboardEventInit) {
  act(() => {
    target.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }),
    );
  });
}

async function focusEditor(editor: Editor) {
  act(() => {
    editor.commands.focus(undefined, { scrollIntoView: false });
  });
  await act(async () => {
    await new Promise((done) => requestAnimationFrame(() => done(undefined)));
  });
}

function mount(value: string, props: { readOnly?: boolean } = {}): Editor {
  const ref = createRef<MarkdownEditorHandle>();
  render(<MarkdownEditor ref={ref} value={value} {...props} />);
  const editor = ref.current?.editor;
  if (!editor) throw new Error("editor missing");
  return editor;
}

describe("editor keyboard shortcuts", () => {
  let now = 0;
  let uninstall: (() => void) | undefined;

  beforeEach(() => {
    now += 1000;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    uninstall = installEditorShortcutListener();
  });

  afterEach(() => {
    uninstall?.();
    vi.restoreAllMocks();
  });

  it("recognizes the formatting and block chords, including a lowercase shift key", () => {
    const key = (init: KeyboardEventInit) =>
      matchEditorShortcut(new KeyboardEvent("keydown", init));
    expect(key({ key: "b", ctrlKey: true })).toBe("bold");
    expect(key({ key: "i", metaKey: true })).toBe("italic");
    expect(key({ key: "e", ctrlKey: true })).toBe("code");
    expect(key({ key: "u", ctrlKey: true })).toBe("underline");
    expect(key({ key: "s", ctrlKey: true, shiftKey: true })).toBe("strike");
    expect(key({ key: "S", metaKey: true, shiftKey: true })).toBe("strike");
    expect(key({ key: "h", ctrlKey: true, shiftKey: true })).toBe("highlight");
    expect(key({ key: "d", ctrlKey: true, shiftKey: true })).toBe("duplicate-block");
    expect(key({ key: "k", ctrlKey: true, shiftKey: true })).toBe("delete-block");
    expect(key({ key: "ArrowUp", altKey: true })).toBe("move-block-up");
    expect(key({ key: "ArrowDown", altKey: true })).toBe("move-block-down");
    expect(key({ key: "b" })).toBeNull();
    expect(key({ key: "p", ctrlKey: true })).toBeNull();
    expect(key({ key: "f", metaKey: true })).toBeNull();
  });

  it("wraps a markdown selection with each formatting marker", () => {
    expect(wrapMarkdownSelection("a b c", 2, 3, "bold")).toEqual({
      value: "a **b** c",
      start: 4,
      end: 5,
    });
    expect(wrapMarkdownSelection("x", 0, 1, "underline")?.value).toBe("<u>x</u>");
    expect(wrapMarkdownSelection("x", 0, 1, "highlight")?.value).toBe("==x==");
    expect(wrapMarkdownSelection("x", 0, 1, "duplicate-block")).toBeNull();
  });

  it("lists every chord once, each with a menu id and an accelerator", () => {
    const ids = EDITOR_SHORTCUTS.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const shortcut of EDITOR_SHORTCUTS) {
      expect(shortcut.menuId).toMatch(/^editor_/);
      expect(shortcut.accelerator).toBeTruthy();
    }
  });

  it("bolds the selection in the rendered editor once", () => {
    const editor = mount("hello vault world");
    selectText(editor, "vault");
    press(editor.view.dom, { key: "b", ctrlKey: true });
    expect(editor.getHTML()).toBe("<p>hello <strong>vault</strong> world</p>");
  });

  it("leaves a code block alone while its language input is focused", async () => {
    const editor = mount("```js\nconst x = 1;\n```");
    fireEvent.click(await screen.findByRole("button", { name: "js" }));
    const input = screen.getByPlaceholderText("language");
    expect(input.closest(".ProseMirror")).not.toBeNull();
    act(() => {
      input.focus();
    });
    const event = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      key: "k",
      ctrlKey: true,
      shiftKey: true,
    });
    act(() => {
      input.dispatchEvent(event);
    });
    expect(event.defaultPrevented).toBe(false);
    expect(editor.getText()).toContain("const x = 1");
    applyEditorShortcut("delete-block");
    expect(editor.getText()).toContain("const x = 1");
  });

  it("refuses the chord when the editor is read-only", () => {
    const editor = mount("hello vault", { readOnly: true });
    selectText(editor, "vault");
    press(editor.view.dom, { key: "b", ctrlKey: true });
    expect(editor.getHTML()).toBe("<p>hello vault</p>");
  });

  it("moves a block with Alt+Up", () => {
    const editor = mount("Alpha\n\nBeta");
    selectText(editor, "Beta");
    press(editor.view.dom, { key: "ArrowUp", altKey: true });
    const paragraphs: string[] = [];
    editor.state.doc.forEach((node) => {
      paragraphs.push(node.textContent);
    });
    expect(paragraphs.filter((text) => text.length > 0)).toEqual(["Beta", "Alpha"]);
  });

  it("applies the menu chord to the editor that last had focus", async () => {
    const editor = mount("hello vault world");
    selectText(editor, "vault");
    await focusEditor(editor);
    const elsewhere = document.createElement("button");
    document.body.append(elsewhere);
    act(() => {
      elsewhere.focus();
    });
    applyEditorShortcut("italic");
    expect(editor.getHTML()).toBe("<p>hello <em>vault</em> world</p>");

    const field = document.createElement("input");
    document.body.append(field);
    act(() => {
      field.focus();
    });
    applyEditorShortcut("underline");
    expect(editor.getHTML()).toBe("<p>hello <em>vault</em> world</p>");
    elsewhere.remove();
    field.remove();
  });

  it("runs one menu chord once when it is delivered twice", async () => {
    const editor = mount("hello vault");
    selectText(editor, "vault");
    await focusEditor(editor);
    applyEditorShortcut("bold");
    applyEditorShortcut("bold");
    expect(editor.getHTML()).toBe("<p>hello <strong>vault</strong></p>");
    now += 1000;
    applyEditorShortcut("bold");
    expect(editor.getHTML()).toBe("<p>hello vault</p>");
  });

  it("wraps markdown in source mode once, including a lowercase shift chord", () => {
    const { unmount } = render(<MarkdownEditor value="hello" mode="source" />);
    const box = screen.getByRole("textbox");
    if (!(box instanceof HTMLTextAreaElement)) throw new Error("expected a textarea");
    box.setSelectionRange(0, 5);
    fireEvent.keyDown(box, { key: "b", ctrlKey: true });
    expect(box).toHaveValue("**hello**");
    unmount();

    render(<MarkdownEditor value="hello" mode="source" />);
    const shifted = screen.getByRole("textbox");
    if (!(shifted instanceof HTMLTextAreaElement)) throw new Error("expected a textarea");
    shifted.setSelectionRange(0, 5);
    fireEvent.keyDown(shifted, { key: "s", ctrlKey: true, shiftKey: true });
    expect(shifted).toHaveValue("~~hello~~");
  });

  it("applies a menu chord to the focused one of two source editors, after the other unmounts", () => {
    const first = render(<MarkdownEditor value="one" mode="source" />);
    render(<MarkdownEditor value="two" mode="source" />);
    const [a, b] = screen.getAllByRole("textbox") as HTMLTextAreaElement[];
    act(() => {
      a.focus();
    });
    a.setSelectionRange(0, 3);
    act(() => applyEditorShortcut("bold"));
    expect(a).toHaveValue("**one**");
    now += 1000;
    act(() => {
      b.focus();
    });
    b.setSelectionRange(0, 3);
    first.unmount();
    act(() => applyEditorShortcut("italic"));
    expect(b).toHaveValue("*two*");
  });

  it("refuses formatting in a read-only source textarea", () => {
    render(<MarkdownEditor value="hello" mode="source" readOnly />);
    const box = screen.getByRole("textbox");
    if (!(box instanceof HTMLTextAreaElement)) throw new Error("expected a textarea");
    box.setSelectionRange(0, 5);
    fireEvent.keyDown(box, { key: "b", ctrlKey: true });
    expect(box).toHaveValue("hello");
  });
});
