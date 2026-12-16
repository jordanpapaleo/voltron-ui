import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Extension } from "@tiptap/core";
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { createRef, StrictMode, useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const renderMermaid = vi.fn();
vi.mock("./mermaid", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./mermaid")>()),
  renderMermaid: (...a: unknown[]) => renderMermaid(...a),
}));

import { docPositionToTextOffset } from "./cursor-position";
import {
  MarkdownEditor,
  type MarkdownEditorHandle,
  type MarkdownEditorProps,
  type MarkdownMode,
} from "./MarkdownEditor";

/**
 * Notes as they sit on disk, minus frontmatter (the app owns that). Several are
 * deliberately *not* in the serializer's canonical form (`*` bullets, a tight
 * task list, a lazy blockquote, extra blank lines, an inline image, CRLF), so a
 * no-edit round trip can only be byte-identical if the editor never rewrites
 * text the user did not touch.
 */
const FIXTURES: Record<string, string> = {
  paragraph: "Hello world",
  heading: "# Title\n\nBody text\n",
  "wiki links (no extension)": "See [[Some Note]] and [[Other|alias]] here.\n",
  "escaped wiki link from an old save": "Old \\[\\[Escaped\\]\\] link\n",
  "inline tags": "Work on #project/alpha and #todo today.\n",
  "star bullets": "* one\n* two\n  * nested\n",
  "dash bullets": "- one\n- two\n",
  ordered: "1. one\n2. two\n3. three\n",
  "tight task list": "- [ ] todo\n- [x] done\n",
  "fenced code": "```js\nconst a = 1;\n```\n",
  mermaid: "```mermaid\nflowchart TD\n    A --> B\n```\n",
  table: "| a | b |\n| --- | --- |\n| 1 | 2 |",
  marks: "**bold** *italic* ~~strike~~ `code` ==hi== <u>u</u>\n",
  blockquote: "> quoted\n> more\n",
  "extra blank lines": "a\n\n\n\nb\n",
  "inline image": "text ![img](assets/a.png) more\n",
  "leading newline (gray-matter)": "\nBody after frontmatter\n",
  crlf: "# Title\r\n\r\n- one\r\n- two\r\n",
  "hard break": "line one  \nline two\n",
  "setext heading": "Title\n=====\n\nBody\n",
  "indented code": "Para\n\n    code line\n    more\n",
  "only a mermaid block": "```mermaid\ngraph TD; A-->B\n```",
  "link with a title": '[x](https://example.com "Title") after\n',
  "html-looking text": "<div>not html</div>\n",
  "list with trailing spaces, no final newline": "- a\n- b  ",
  mixed:
    "# T\n\nPara with [[Link]] and #tag.\n\n- [ ] task\n\n```mermaid\ngraph TD; A-->B\n```\n\n| h |\n| --- |\n| c |\n",
};

function setup(props: Partial<MarkdownEditorProps> = {}) {
  const ref = createRef<MarkdownEditorHandle>();
  const onChange = vi.fn();
  const utils = render(
    <MarkdownEditor ref={ref} value="" onChange={onChange} mode="rendered" {...props} />,
  );
  const handle = () => {
    if (!ref.current) throw new Error("no handle");
    return ref.current;
  };
  return { ...utils, ref, handle, onChange };
}

/** A parent that owns `value` and `mode`, as an app would. */
function Controlled({
  initial,
  initialMode = "rendered",
  handleRef,
  onChange,
  echo = true,
  ...rest
}: {
  initial: string;
  initialMode?: MarkdownMode;
  handleRef?: React.Ref<MarkdownEditorHandle>;
  onChange?: (md: string) => void;
  /** When false the parent never feeds edits back into `value`. */
  echo?: boolean;
} & Partial<MarkdownEditorProps>) {
  const [value, setValue] = useState(initial);
  const [mode, setMode] = useState<MarkdownMode>(initialMode);
  return (
    <>
      <button type="button" onClick={() => setMode(mode === "rendered" ? "source" : "rendered")}>
        flip
      </button>
      <button type="button" onClick={() => setValue("Replaced from disk\n")}>
        external
      </button>
      <MarkdownEditor
        ref={handleRef}
        value={value}
        mode={mode}
        onChange={(md) => {
          onChange?.(md);
          if (echo) setValue(md);
        }}
        {...rest}
      />
    </>
  );
}

function flip() {
  fireEvent.click(screen.getByRole("button", { name: "flip" }));
}

function selectText(handle: MarkdownEditorHandle, needle: string) {
  const editor = handle.editor;
  if (!editor) throw new Error("not in rendered mode");
  let from = -1;
  editor.state.doc.descendants((node, pos) => {
    if (from === -1 && node.isText && node.text?.includes(needle)) {
      from = pos + (node.text.indexOf(needle) ?? 0);
    }
  });
  act(() => {
    editor.commands.setTextSelection({ from, to: from + needle.length });
  });
}

function typeInRendered(handle: MarkdownEditorHandle, text: string) {
  const editor = handle.editor;
  if (!editor) throw new Error("not in rendered mode");
  act(() => {
    editor.view.dispatch(editor.state.tr.insertText(text));
  });
}

function sourceBox(): HTMLTextAreaElement {
  const box = screen.getByRole("textbox", { name: "Markdown source" });
  if (!(box instanceof HTMLTextAreaElement)) throw new Error("expected a textarea");
  return box;
}

beforeEach(() => {
  renderMermaid.mockReset();
  renderMermaid.mockResolvedValue("<svg></svg>");
});

describe("MarkdownEditor — rendered mode", () => {
  it("renders the markdown as rich text in an editable textbox", () => {
    setup({ value: "# Title\n\nSome **bold** text" });
    const box = screen.getByRole("textbox", { name: "Markdown editor" });
    expect(box).toHaveAttribute("contenteditable", "true");
    expect(box.querySelector("h1")).toHaveTextContent("Title");
    expect(box.querySelector("strong")).toHaveTextContent("bold");
  });

  it("gives markdown to onChange when the user edits", () => {
    const { handle, onChange } = setup({ value: "Hello" });
    act(() => {
      handle().editor?.commands.setTextSelection(6);
    });
    typeInRendered(handle(), " world");
    expect(onChange).toHaveBeenLastCalledWith("Hello world");
    expect(handle().getMarkdown()).toBe("Hello world");
  });

  it("does not call onChange on mount, on a new value, or when read-only toggles", () => {
    const onChange = vi.fn();
    const { rerender } = render(<MarkdownEditor value="one" onChange={onChange} mode="rendered" />);
    rerender(<MarkdownEditor value="two" onChange={onChange} mode="rendered" />);
    rerender(<MarkdownEditor value="two" onChange={onChange} mode="rendered" readOnly />);
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole("textbox")).toHaveTextContent("two");
  });

  it("writes wiki links unescaped when there is no wiki-link extension", () => {
    const { handle, onChange } = setup({ value: "See [[Some Note]]" });
    act(() => {
      handle().editor?.commands.setTextSelection(1);
    });
    typeInRendered(handle(), "Also ");
    expect(onChange).toHaveBeenLastCalledWith("Also See [[Some Note]]");
  });

  it("reports the original bytes again when an edit is undone", () => {
    const value = "* star\n* list\n";
    const { handle, onChange } = setup({ value });
    typeInRendered(handle(), "x");
    expect(onChange).toHaveBeenLastCalledWith(expect.stringContaining("x"));
    act(() => {
      handle().editor?.commands.undo();
    });
    expect(onChange).toHaveBeenLastCalledWith(value);
    expect(handle().getMarkdown()).toBe(value);
  });

  it("is read-only when readOnly is set, and editable again when cleared", () => {
    const { rerender, handle } = setup({ value: "Locked", readOnly: true });
    expect(handle().editor?.isEditable).toBe(false);
    expect(screen.getByRole("textbox")).toHaveAttribute("contenteditable", "false");
    rerender(<MarkdownEditor ref={undefined} value="Locked" mode="rendered" />);
    expect(screen.getByRole("textbox")).toHaveAttribute("contenteditable", "true");
  });

  it("shows the placeholder on an empty document", () => {
    setup({ value: "", placeholder: "Start writing…" });
    const empty = screen.getByRole("textbox").querySelector("p");
    expect(empty).toHaveAttribute("data-placeholder", "Start writing…");
  });

  it("resolves image URLs for display but keeps the markdown src", () => {
    const { handle } = setup({
      value: "![a](assets/a.png)",
      resolveImage: (src) => `asset://vault/${src}`,
    });
    expect(screen.getByRole("textbox").querySelector("img")).toHaveAttribute(
      "src",
      "asset://vault/assets/a.png",
    );
    act(() => {
      handle().editor?.commands.insertContentAt(0, {
        type: "paragraph",
        content: [{ type: "text", text: "Shot" }],
      });
    });
    const markdown = handle().getMarkdown();
    expect(markdown.startsWith("Shot\n\n![a](assets/a.png)")).toBe(true);
    expect(markdown).not.toContain("asset://");
  });

  it("runs app extensions (e.g. Helm's wiki links and inline tags)", () => {
    const key = new PluginKey("tag-deco");
    const TagDecorations = Extension.create({
      name: "tagDecorations",
      addProseMirrorPlugins() {
        return [
          new Plugin({
            key,
            props: {
              decorations(state) {
                const decos: Decoration[] = [];
                state.doc.descendants((node, pos) => {
                  if (!node.isText) return;
                  for (const m of (node.text ?? "").matchAll(/#\w+/g)) {
                    const from = pos + (m.index ?? 0);
                    decos.push(Decoration.inline(from, from + m[0].length, { class: "app-tag" }));
                  }
                });
                return DecorationSet.create(state.doc, decos);
              },
            },
          }),
        ];
      },
    });
    setup({ value: "A #tag here", extensions: [TagDecorations] });
    expect(screen.getByRole("textbox").querySelector(".app-tag")).toHaveTextContent("#tag");
  });

  it("calls onReady with the handle and onBlur when focus leaves", () => {
    const onReady = vi.fn();
    const onBlur = vi.fn();
    setup({ value: "x", onReady, onBlur });
    expect(onReady).toHaveBeenCalledTimes(1);
    expect(onReady.mock.calls[0][0].getMarkdown()).toBe("x");
    fireEvent.blur(screen.getByRole("textbox"));
    expect(onBlur).toHaveBeenCalled();
  });

  it("loads a new value without onChange and keeps editing afterwards", () => {
    const onChange = vi.fn();
    const ref = createRef<MarkdownEditorHandle>();
    render(<Controlled initial="First\n" handleRef={ref} onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: "external" }));
    expect(screen.getByRole("textbox", { name: "Markdown editor" })).toHaveTextContent(
      "Replaced from disk",
    );
    expect(onChange).not.toHaveBeenCalled();
    expect(ref.current?.getMarkdown()).toBe("Replaced from disk\n");
  });

  it("setMarkdown replaces the text without calling onChange", () => {
    const { handle, onChange } = setup({ value: "a" });
    act(() => handle().setMarkdown("b\n"));
    expect(handle().getMarkdown()).toBe("b\n");
    expect(screen.getByRole("textbox")).toHaveTextContent("b");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("pastes an image through onPasteImage and inserts what it returns", async () => {
    const onPasteImage = vi.fn().mockResolvedValue({ src: "assets/1.png", alt: "1.png" });
    const { handle, onChange } = setup({ value: "", onPasteImage });
    const file = new File(["x"], "shot.png", { type: "image/png" });
    const event = new Event("paste", { bubbles: true, cancelable: true }) as ClipboardEvent;
    Object.defineProperty(event, "clipboardData", {
      value: {
        items: [{ type: "image/png", getAsFile: () => file }],
        getData: () => "",
      },
    });
    await act(async () => {
      handle().editor?.view.dom.dispatchEvent(event);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(onPasteImage).toHaveBeenCalledWith(file);
    expect(event.defaultPrevented).toBe(true);
    expect(onChange).toHaveBeenLastCalledWith(expect.stringContaining("![1.png](assets/1.png)"));
  });
});

describe("MarkdownEditor — source mode", () => {
  it("edits the raw markdown in a textarea", () => {
    const { onChange } = setup({ value: "# Title\n\n**raw**", mode: "source" });
    const box = sourceBox();
    expect(box).toHaveValue("# Title\n\n**raw**");
    fireEvent.change(box, { target: { value: "# Title\n\n**raw** more" } });
    expect(onChange).toHaveBeenLastCalledWith("# Title\n\n**raw** more");
  });

  it("is read-only when readOnly is set", () => {
    const { onChange } = setup({ value: "fixed", mode: "source", readOnly: true });
    const box = sourceBox();
    expect(box).toHaveAttribute("readonly");
    fireEvent.change(box, { target: { value: "changed" } });
    expect(onChange).not.toHaveBeenCalled();
  });

  it("wraps the selection with formatting chords", () => {
    const { onChange } = setup({ value: "hello", mode: "source" });
    const box = sourceBox();
    box.setSelectionRange(0, 5);
    fireEvent.keyDown(box, { key: "b", ctrlKey: true });
    expect(box).toHaveValue("**hello**");
    expect(onChange).toHaveBeenLastCalledWith("**hello**");
  });

  it("keeps a CRLF file's line endings when edited", () => {
    const { onChange } = setup({ value: "a\r\nb\r\n", mode: "source" });
    const box = sourceBox();
    expect(box).toHaveValue("a\nb\n");
    fireEvent.change(box, { target: { value: "a\nb\nc\n" } });
    expect(onChange).toHaveBeenLastCalledWith("a\r\nb\r\nc\r\n");
  });

  it("loads a new value from the parent", () => {
    render(<Controlled initial="First\n" initialMode="source" />);
    fireEvent.click(screen.getByRole("button", { name: "external" }));
    expect(sourceBox()).toHaveValue("Replaced from disk\n");
  });
});

describe("MarkdownEditor — switching modes", () => {
  it("never loses an edit made in rendered mode", () => {
    const ref = createRef<MarkdownEditorHandle>();
    render(<Controlled initial="Hello" handleRef={ref} />);
    act(() => {
      ref.current?.editor?.commands.setTextSelection(6);
    });
    typeInRendered(ref.current as MarkdownEditorHandle, " there");
    flip();
    expect(sourceBox()).toHaveValue("Hello there");
  });

  it("never loses an edit made in source mode", () => {
    render(<Controlled initial="Hello" initialMode="source" />);
    fireEvent.change(sourceBox(), { target: { value: "Hello **there**" } });
    flip();
    const box = screen.getByRole("textbox", { name: "Markdown editor" });
    expect(box.querySelector("strong")).toHaveTextContent("there");
  });

  it("keeps edits even when the parent does not feed them back into value", () => {
    const ref = createRef<MarkdownEditorHandle>();
    render(<Controlled initial="Hello" initialMode="source" echo={false} handleRef={ref} />);
    fireEvent.change(sourceBox(), { target: { value: "Hello source" } });
    flip();
    expect(ref.current?.getMarkdown()).toBe("Hello source");
    act(() => {
      ref.current?.editor?.commands.setTextSelection(13);
    });
    typeInRendered(ref.current as MarkdownEditorHandle, "!");
    flip();
    expect(sourceBox()).toHaveValue("Hello source!");
  });

  it("carries the caret across the switch as a text offset", async () => {
    const ref = createRef<MarkdownEditorHandle>();
    render(<Controlled initial={"# Title\n\nSome **bold** words"} handleRef={ref} />);
    selectText(ref.current as MarkdownEditorHandle, "words");
    const editor = ref.current?.editor;
    if (!editor) throw new Error("no editor");
    act(() => {
      editor.view.dispatch(
        editor.state.tr.setSelection(
          TextSelection.create(editor.state.doc, editor.state.selection.from),
        ),
      );
    });
    const offset = docPositionToTextOffset(editor.state.doc, editor.state.selection.head);
    flip();
    await act(async () => {
      await new Promise((done) => requestAnimationFrame(() => done(undefined)));
    });
    const box = sourceBox();
    expect(box.value.slice(box.selectionStart)).toBe("words");
    expect(ref.current?.getCursorTextOffset()).toBe(offset);

    flip();
    await act(async () => {
      await new Promise((done) => requestAnimationFrame(() => done(undefined)));
    });
    const back = ref.current?.editor;
    if (!back) throw new Error("no editor after switching back");
    expect(docPositionToTextOffset(back.state.doc, back.state.selection.head)).toBe(offset);
  });

  it("does not call onChange for a switch with no edit", () => {
    const onChange = vi.fn();
    render(<Controlled initial={FIXTURES.mixed} onChange={onChange} />);
    flip();
    flip();
    flip();
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe("MarkdownEditor — StrictMode", () => {
  it("does not take focus on mount, and still carries edits and the caret across a switch", async () => {
    const onChange = vi.fn();
    const ref = createRef<MarkdownEditorHandle>();
    // A restore is the only thing that schedules a frame on mount; StrictMode's
    // rehearsal unmount must not leave a caret handoff behind for it.
    const frames = vi.spyOn(window, "requestAnimationFrame");
    render(
      <StrictMode>
        <Controlled initial={"Alpha\n\nBeta words"} handleRef={ref} onChange={onChange} />
      </StrictMode>,
    );
    expect(frames).not.toHaveBeenCalled();
    frames.mockRestore();
    expect(document.activeElement).toBe(document.body);
    expect(onChange).not.toHaveBeenCalled();

    flip();
    await act(async () => {
      await new Promise((done) => requestAnimationFrame(() => done(undefined)));
    });
    expect(sourceBox()).toHaveValue("Alpha\n\nBeta words");
    fireEvent.change(sourceBox(), { target: { value: "Alpha\n\nBeta words!" } });
    flip();
    expect(ref.current?.getMarkdown()).toBe("Alpha\n\nBeta words!");
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});

describe("MarkdownEditor — no-edit round trip is byte-identical", () => {
  for (const [name, markdown] of Object.entries(FIXTURES)) {
    it(name, () => {
      const onChange = vi.fn();
      const ref = createRef<MarkdownEditorHandle>();
      render(<Controlled initial={markdown} handleRef={ref} onChange={onChange} />);
      // Click around: selection-only transactions are not edits.
      act(() => {
        ref.current?.editor?.commands.setTextSelection(1);
        ref.current?.editor?.commands.focus("end");
      });
      expect(ref.current?.getMarkdown()).toBe(markdown);
      flip();
      expect(ref.current?.getMarkdown()).toBe(markdown);
      expect(sourceBox()).toHaveValue(markdown.replace(/\r\n/g, "\n"));
      flip();
      expect(ref.current?.getMarkdown()).toBe(markdown);
      expect(onChange).not.toHaveBeenCalled();
    });
  }
});

describe("MarkdownEditor — review fixes", () => {
  it("keeps the reloaded text when undo follows a reload (a load is not undoable)", () => {
    const { handle, onChange } = setup({ value: "Old local text" });
    act(() => {
      handle().editor?.commands.setTextSelection(1);
    });
    typeInRendered(handle(), "x");
    onChange.mockClear();
    act(() => handle().setMarkdown("New text from disk\n"));
    act(() => {
      handle().editor?.commands.undo();
    });
    expect(handle().getMarkdown()).toBe("New text from disk\n");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("ignores a late save echo of an earlier edit instead of reloading it", () => {
    const onChange = vi.fn();
    const ref = createRef<MarkdownEditorHandle>();
    const { rerender } = render(
      <MarkdownEditor ref={ref} value="Start" onChange={onChange} mode="rendered" />,
    );
    const handle = ref.current as MarkdownEditorHandle;
    act(() => {
      handle.editor?.commands.setTextSelection(6);
    });
    typeInRendered(handle, " one");
    const first = onChange.mock.calls.at(-1)?.[0] as string;
    typeInRendered(handle, " two");
    // The store catches up with the first save after the second edit.
    rerender(<MarkdownEditor ref={ref} value={first} onChange={onChange} mode="rendered" />);
    expect(handle.getMarkdown()).toBe("Start one two");
    // A real reload (text it never reported) still replaces it.
    rerender(<MarkdownEditor ref={ref} value="From disk" onChange={onChange} mode="rendered" />);
    expect(handle.getMarkdown()).toBe("From disk");
  });

  it("does not serialize per keystroke with onEdit, and caches the body until the next edit", () => {
    const onEdit = vi.fn();
    const ref = createRef<MarkdownEditorHandle>();
    render(<MarkdownEditor ref={ref} value="Hello" onEdit={onEdit} mode="rendered" />);
    const handle = ref.current as MarkdownEditorHandle;
    const editor = handle.editor;
    if (!editor) throw new Error("no editor");
    const storage = editor.storage as unknown as { markdown: { getMarkdown: () => string } };
    const serialize = vi.spyOn(storage.markdown, "getMarkdown");
    act(() => {
      editor.commands.setTextSelection(6);
    });
    for (const ch of [" ", "w", "o", "r", "l", "d"]) typeInRendered(handle, ch);
    expect(onEdit).toHaveBeenCalledTimes(6);
    expect(serialize).not.toHaveBeenCalled();
    expect(handle.getMarkdown()).toBe("Hello world");
    expect(handle.getMarkdown()).toBe("Hello world");
    expect(serialize).toHaveBeenCalledTimes(1);
  });

  it("keeps a lazily serialized edit across a mode switch", () => {
    const ref = createRef<MarkdownEditorHandle>();
    const { rerender } = render(<MarkdownEditor ref={ref} value="Hello" onEdit={() => {}} />);
    act(() => {
      ref.current?.editor?.commands.setTextSelection(6);
    });
    typeInRendered(ref.current as MarkdownEditorHandle, "!");
    rerender(<MarkdownEditor ref={ref} value="Hello" onEdit={() => {}} mode="source" />);
    expect(sourceBox()).toHaveValue("Hello!");
    expect(ref.current?.getMarkdown()).toBe("Hello!");
  });

  it("never navigates on a link click; opens it through onOpenLink when asked", () => {
    const onOpenLink = vi.fn();
    const { rerender } = render(
      <MarkdownEditor value="[site](https://example.com)" onOpenLink={onOpenLink} readOnly />,
    );
    const click = (init: MouseEventInit = {}) => {
      const anchor = screen.getByRole("textbox").querySelector("a");
      if (!anchor) throw new Error("no link");
      const event = new MouseEvent("click", { bubbles: true, cancelable: true, ...init });
      act(() => {
        anchor.dispatchEvent(event);
      });
      return event;
    };
    // Read-only: a plain click opens through the app.
    expect(click().defaultPrevented).toBe(true);
    expect(onOpenLink).toHaveBeenLastCalledWith("https://example.com");
    onOpenLink.mockClear();

    // Editable: a plain click only places the caret; ⌘-click opens.
    rerender(<MarkdownEditor value="[site](https://example.com)" onOpenLink={onOpenLink} />);
    expect(click().defaultPrevented).toBe(true);
    expect(onOpenLink).not.toHaveBeenCalled();
    expect(click({ metaKey: true }).defaultPrevented).toBe(true);
    expect(onOpenLink).toHaveBeenCalledWith("https://example.com");
  });

  it("opens a note that is only diagrams with their source hidden", async () => {
    const { container } = setup({
      value: "```mermaid\ngraph TD; A-->B\n```\n\n```mermaid\ngraph TD; C-->D\n```",
      readOnly: true,
    });
    await waitFor(() =>
      expect(container.querySelectorAll(".vt-md-code-block pre")).toHaveLength(2),
    );
    const pres = [...container.querySelectorAll(".vt-md-code-block pre")];
    for (const pre of pres) expect(pre).toHaveClass("vt-md-code-collapsed");
  });

  it("keeps a final newline the loaded text had when an edit is serialized", () => {
    const { handle, onChange } = setup({ value: "Hello\n" });
    act(() => {
      handle().editor?.commands.setTextSelection(6);
    });
    typeInRendered(handle(), "!");
    expect(onChange).toHaveBeenLastCalledWith("Hello!\n");
  });

  it("calls onBlur only when focus leaves the editor", () => {
    const onBlur = vi.fn();
    setup({ value: "x", onBlur, slots: { before: <input aria-label="inside" /> } });
    const box = screen.getByRole("textbox", { name: "Markdown editor" });
    fireEvent.blur(box, { relatedTarget: screen.getByLabelText("inside") });
    expect(onBlur).not.toHaveBeenCalled();
    fireEvent.blur(box, { relatedTarget: document.body });
    expect(onBlur).toHaveBeenCalledTimes(1);
  });

  it("reports nothing for a read-only mount, and the original bytes after a checkbox goes and comes back", () => {
    const markdown = "- [ ] todo\n- [x] done\n";
    const { handle, onChange } = setup({ value: markdown, readOnly: true });
    expect(handle().getMarkdown()).toBe(markdown);
    expect(onChange).not.toHaveBeenCalled();

    const editable = setup({ value: markdown });
    const editor = editable.handle().editor;
    if (!editor) throw new Error("no editor");
    let pos = -1;
    editor.state.doc.descendants((node, nodePos) => {
      if (pos === -1 && node.type.name === "taskItem") pos = nodePos;
    });
    const toggle = () =>
      act(() => {
        const node = editor.state.doc.nodeAt(pos);
        editor.view.dispatch(
          editor.state.tr.setNodeMarkup(pos, undefined, {
            ...node?.attrs,
            checked: !node?.attrs.checked,
          }),
        );
      });
    toggle();
    expect(editable.onChange).toHaveBeenLastCalledWith(expect.stringContaining("[x] todo"));
    toggle();
    expect(editable.onChange).toHaveBeenLastCalledWith(markdown);
  });
});

describe("MarkdownEditor — locking hides code-block controls", () => {
  it("flipping readOnly at runtime hides the language button (hidden, not disabled)", async () => {
    const value = "```js\nconst x = 1;\n```\n";
    const { rerender } = render(
      <MarkdownEditor value={value} onChange={vi.fn()} mode="rendered" />,
    );
    await waitFor(() => expect(screen.getByRole("button", { name: "js" })).toBeInTheDocument());

    rerender(<MarkdownEditor value={value} onChange={vi.fn()} mode="rendered" readOnly />);
    await waitFor(() => expect(screen.queryByRole("button", { name: "js" })).toBeNull());
    expect(screen.getByText("js")).toBeInTheDocument();

    rerender(<MarkdownEditor value={value} onChange={vi.fn()} mode="rendered" />);
    await waitFor(() => expect(screen.getByRole("button", { name: "js" })).toBeInTheDocument());
  });
});

describe("MarkdownEditor — find and replace", () => {
  it("counts matches in rendered mode and replaces them", () => {
    const onClose = vi.fn();
    const { onChange } = setup({
      value: "cat and cat",
      find: { open: true, expanded: true, allowReplace: true, onExpand: vi.fn(), onClose },
    });
    fireEvent.change(screen.getByPlaceholderText("Find"), { target: { value: "cat" } });
    expect(screen.getByText("1 of 2")).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText("Replace"), { target: { value: "dog" } });
    fireEvent.click(screen.getByRole("button", { name: "Replace All" }));
    expect(onChange).toHaveBeenLastCalledWith("dog and dog");
    fireEvent.keyDown(screen.getByPlaceholderText("Find"), { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
  });

  const findOpen = {
    open: true,
    expanded: true,
    allowReplace: true,
    onExpand: vi.fn(),
    onClose: vi.fn(),
  };

  it("source replace after inserting text before a match replaces the shifted match, not the old offsets", () => {
    const { onChange } = setup({ value: "cat and cat", mode: "source", find: findOpen });
    fireEvent.change(screen.getByPlaceholderText("Find"), { target: { value: "cat" } });
    expect(screen.getByText("1 of 2")).toBeInTheDocument();

    fireEvent.change(screen.getByRole("textbox", { name: "Markdown source" }), {
      target: { value: "new cat and cat" },
    });
    fireEvent.change(screen.getByPlaceholderText("Replace"), { target: { value: "dog" } });
    fireEvent.click(screen.getByRole("button", { name: "Replace" }));

    expect(onChange).toHaveBeenLastCalledWith("new dog and cat");
  });

  it("source matches follow an edit that removes a match, and the active index is clamped", () => {
    const { onChange } = setup({ value: "cat and cat", mode: "source", find: findOpen });
    fireEvent.change(screen.getByPlaceholderText("Find"), { target: { value: "cat" } });
    fireEvent.click(screen.getByRole("button", { name: "Next match" }));
    expect(screen.getByText("2 of 2")).toBeInTheDocument();

    fireEvent.change(screen.getByRole("textbox", { name: "Markdown source" }), {
      target: { value: "cat and dog" },
    });
    expect(screen.getByText("1 of 1")).toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText("Replace"), { target: { value: "cow" } });
    fireEvent.click(screen.getByRole("button", { name: "Replace" }));
    expect(onChange).toHaveBeenLastCalledWith("cow and dog");
  });

  it("source matches follow a load", () => {
    const { handle } = setup({ value: "cat and cat", mode: "source", find: findOpen });
    fireEvent.change(screen.getByPlaceholderText("Find"), { target: { value: "cat" } });
    expect(screen.getByText("1 of 2")).toBeInTheDocument();

    act(() => handle().setMarkdown("one cat"));
    expect(screen.getByText("1 of 1")).toBeInTheDocument();
  });

  it("source Replace All uses the current text, not cached offsets", () => {
    const { onChange } = setup({ value: "cat and cat", mode: "source", find: findOpen });
    fireEvent.change(screen.getByPlaceholderText("Find"), { target: { value: "cat" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Markdown source" }), {
      target: { value: "a cat, cat and cat" },
    });
    fireEvent.change(screen.getByPlaceholderText("Replace"), { target: { value: "dog" } });
    fireEvent.click(screen.getByRole("button", { name: "Replace All" }));
    expect(onChange).toHaveBeenLastCalledWith("a dog, dog and dog");
  });

  it("rich replace skips a mapped range whose text no longer matches", () => {
    const { handle, onChange } = setup({ value: "cat and cat", find: findOpen });
    fireEvent.change(screen.getByPlaceholderText("Find"), { target: { value: "cat" } });
    expect(screen.getByText("1 of 2")).toBeInTheDocument();

    // Turn the first match into "cut": its mapped range still spans those 3 characters.
    const editor = handle().editor;
    if (!editor) throw new Error("no editor");
    act(() => {
      editor.view.dispatch(editor.state.tr.insertText("u", 2, 3));
    });
    expect(screen.getByText("1 of 1")).toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText("Replace"), { target: { value: "dog" } });
    fireEvent.click(screen.getByRole("button", { name: "Replace" }));
    expect(onChange).toHaveBeenLastCalledWith("cut and dog");
  });

  it("rich matches pick up text typed after the search", () => {
    const { handle } = setup({ value: "cat and dog", find: findOpen });
    fireEvent.change(screen.getByPlaceholderText("Find"), { target: { value: "cat" } });
    expect(screen.getByText("1 of 1")).toBeInTheDocument();
    const editor = handle().editor;
    if (!editor) throw new Error("no editor");
    act(() => {
      editor.view.dispatch(editor.state.tr.insertText(" cat", editor.state.doc.content.size - 1));
    });
    expect(screen.getByText("1 of 2")).toBeInTheDocument();
  });

  it("source: a new match before the active one keeps the same occurrence active", () => {
    const { onChange } = setup({ value: "cat and cat", mode: "source", find: findOpen });
    fireEvent.change(screen.getByPlaceholderText("Find"), { target: { value: "cat" } });
    fireEvent.click(screen.getByRole("button", { name: "Next match" }));
    expect(screen.getByText("2 of 2")).toBeInTheDocument();
    fireEvent.change(screen.getByRole("textbox", { name: "Markdown source" }), {
      target: { value: "cat cat and cat" },
    });
    expect(screen.getByText("3 of 3")).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText("Replace"), { target: { value: "dog" } });
    fireEvent.click(screen.getByRole("button", { name: "Replace" }));
    expect(onChange).toHaveBeenLastCalledWith("cat cat and dog");
  });

  it("rich: a new match before the active one keeps the same occurrence active", () => {
    const { handle, onChange } = setup({ value: "cat and cat", find: findOpen });
    fireEvent.change(screen.getByPlaceholderText("Find"), { target: { value: "cat" } });
    fireEvent.click(screen.getByRole("button", { name: "Next match" }));
    expect(screen.getByText("2 of 2")).toBeInTheDocument();
    const editor = handle().editor;
    if (!editor) throw new Error("no editor");
    act(() => {
      editor.view.dispatch(editor.state.tr.insertText("cat ", 1));
    });
    expect(screen.getByText("3 of 3")).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText("Replace"), { target: { value: "dog" } });
    fireEvent.click(screen.getByRole("button", { name: "Replace" }));
    expect(onChange).toHaveBeenLastCalledWith("cat cat and dog");
  });

  it("finds in source mode and hides Replace while read-only", () => {
    setup({
      value: "cat and cat",
      mode: "source",
      readOnly: true,
      find: {
        open: true,
        expanded: true,
        allowReplace: false,
        onExpand: vi.fn(),
        onClose: vi.fn(),
      },
    });
    fireEvent.change(screen.getByPlaceholderText("Find"), { target: { value: "cat" } });
    expect(screen.getByText("1 of 2")).toBeInTheDocument();
    expect(screen.queryByPlaceholderText("Replace")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /replace/i })).not.toBeInTheDocument();
  });
});

describe("MarkdownEditor — layout", () => {
  it("fills its container and renders the slots", () => {
    const { container } = setup({
      value: "x",
      slots: {
        toolbar: <span>toolbar slot</span>,
        before: <span>before slot</span>,
        after: <span>after slot</span>,
        footer: <span>footer slot</span>,
        overlay: <span>overlay slot</span>,
      },
    });
    const root = container.firstElementChild;
    expect(root).toHaveClass("vt-md", "h-full", "w-full");
    for (const text of ["toolbar", "before", "after", "footer", "overlay"]) {
      expect(screen.getByText(`${text} slot`)).toBeInTheDocument();
    }
  });

  it("shows its own mode toggle when onModeChange is given", () => {
    const onModeChange = vi.fn();
    setup({ value: "x", onModeChange });
    fireEvent.click(screen.getByRole("button", { name: "Markdown" }));
    expect(onModeChange).toHaveBeenCalledWith("source");
  });
});
