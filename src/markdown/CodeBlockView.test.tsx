import { act, fireEvent, render, screen } from "@testing-library/react";
import { EditorContent, useEditor } from "@tiptap/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const renderMermaid = vi.fn();
vi.mock("./mermaid", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./mermaid")>()),
  renderMermaid: (...a: unknown[]) => renderMermaid(...a),
}));

import type { Editor } from "@tiptap/core";
import { richCodeBlock } from "./CodeBlockView";
import { getEditorMarkdown, markdownExtensions } from "./extensions";
import { MermaidSourceExtension } from "./MermaidSource";

const DOC = [
  "Intro",
  "",
  "```mermaid",
  "flowchart TD",
  "    A[Start] --> B{Ok?}",
  "```",
  "",
  "```Mermaid",
  "sequenceDiagram",
  "    A->>B: hi",
  "```",
  "",
  "```js",
  "const x = 1;",
  "```",
].join("\n");

let editorRef: Editor | null = null;

function Harness({ content, editable = true }: { content: string; editable?: boolean }) {
  const editor = useEditor({
    extensions: [...markdownExtensions(richCodeBlock()), MermaidSourceExtension],
    content,
    editable,
  });
  editorRef = editor;
  return <EditorContent editor={editor} />;
}

async function settle() {
  // Node views mount after the editor, then each preview awaits its render.
  for (let i = 0; i < 3; i++) {
    await act(async () => {
      await vi.runOnlyPendingTimersAsync();
    });
  }
}

async function mount(content = DOC, editable = true) {
  const result = render(<Harness content={content} editable={editable} />);
  await settle();
  return result;
}

function caretBlock(): string {
  const parent = editorRef?.state.selection.$head.parent;
  return parent?.type.name === "codeBlock" ? String(parent.attrs.language) : "text";
}

function collapsed(container: HTMLElement) {
  return [...container.querySelectorAll(".vt-md-code-block pre")].map((p) =>
    p.classList.contains("vt-md-code-collapsed"),
  );
}

describe("CodeBlockView", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    editorRef = null;
    renderMermaid.mockReset();
    renderMermaid.mockImplementation(async (src: string) => `<svg data-src="${src.length}"></svg>`);
  });

  it("renders mermaid blocks as labelled diagrams, whatever the language casing", async () => {
    await mount();
    expect(screen.getByRole("img", { name: "Flowchart diagram" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Sequence diagram" })).toBeInTheDocument();
    expect(renderMermaid).toHaveBeenCalledTimes(2);
  });

  it("hides mermaid source but leaves other code visible", async () => {
    const { container } = await mount();
    expect(collapsed(container)).toEqual([true, true, false]);
  });

  it("keeps the source hidden when the caret is placed in the diagram's block", async () => {
    const { container } = await mount();
    act(() => {
      editorRef?.commands.focus();
      editorRef?.commands.setTextSelection(10);
    });
    expect(collapsed(container)).toEqual([true, true, false]);
    expect(caretBlock()).not.toMatch(/^mermaid$/i);
  });

  it("toggles the source with a keyboard-reachable Edit source button", async () => {
    const { container } = await mount();
    const buttons = screen.getAllByRole("button", { name: "Edit source" });
    expect(buttons).toHaveLength(2);
    expect(buttons[0]).toHaveAttribute("aria-expanded", "false");

    act(() => buttons[0].click());
    expect(collapsed(container)).toEqual([false, true, false]);
    const { $from } = editorRef?.state.selection ?? {};
    expect($from?.parent.textContent).toContain("flowchart TD");
    const hide = screen.getByRole("button", { name: "Hide source" });
    expect(hide).toHaveAttribute("aria-expanded", "true");

    act(() => hide.click());
    expect(collapsed(container)).toEqual([true, true, false]);
    expect(caretBlock()).not.toMatch(/^mermaid$/i);
  });

  it("hides the source again on Escape", async () => {
    const { container } = await mount();
    act(() => screen.getAllByRole("button", { name: "Edit source" })[1].click());
    expect(collapsed(container)).toEqual([true, false, false]);
    act(() => {
      fireEvent.keyDown(container.querySelector(".ProseMirror") as Element, { key: "Escape" });
    });
    expect(collapsed(container)).toEqual([true, true, false]);
  });

  it("opens the source when the diagram is clicked", async () => {
    const { container } = await mount();
    act(() => {
      fireEvent.click(screen.getByRole("img", { name: "Flowchart diagram" }));
    });
    expect(collapsed(container)).toEqual([false, true, false]);
  });

  it("round-trips the markdown source unchanged", async () => {
    await mount();
    if (!editorRef) throw new Error("editor not mounted");
    expect(getEditorMarkdown(editorRef)).toBe(DOC);
  });

  it("read-only code block renders no language button", async () => {
    const { container } = await mount("```js\nconst x = 1;\n```", false);
    expect(container.querySelector(".vt-md-code-block")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "js" })).toBeNull();
    expect(container.querySelector(".vt-md-code-lang-btn")).toBeNull();
  });

  it("read-only code block shows its language as plain text", async () => {
    const { container } = await mount("```js\nconst x = 1;\n```", false);
    const label = container.querySelector(".vt-md-code-lang-label");
    expect(label?.textContent).toBe("js");
    expect(label?.tagName).toBe("SPAN");
  });

  it("read-only code block without a language shows no label", async () => {
    const { container } = await mount("```\nplain\n```", false);
    expect(container.querySelector(".vt-md-code-lang-label")).toBeNull();
  });

  it("an editable code block still changes its language through the picker", async () => {
    await mount("```js\nconst x = 1;\n```");
    act(() => screen.getByRole("button", { name: "js" }).click());
    const input = screen.getByPlaceholderText("language");
    act(() => {
      fireEvent.change(input, { target: { value: "rust" } });
    });
    act(() => {
      fireEvent.keyDown(input, { key: "Enter" });
    });
    expect(languages()).toEqual(["rust"]);
  });

  it("locking the editor while the picker is open makes commit a no-op", async () => {
    await mount("```js\nconst x = 1;\n```");
    act(() => screen.getByRole("button", { name: "js" }).click());
    const input = screen.getByPlaceholderText("language");
    act(() => {
      fireEvent.change(input, { target: { value: "python" } });
    });

    act(() => editorRef?.setEditable(false));
    act(() => {
      fireEvent.keyDown(input, { key: "Enter" });
    });
    expect(languages()).toEqual(["js"]);

    // Blur commits too; it must be a no-op as well.
    act(() => {
      fireEvent.blur(input);
    });
    expect(languages()).toEqual(["js"]);
  });

  it("locking the editor makes picking a suggestion a no-op", async () => {
    await mount("```js\nconst x = 1;\n```");
    act(() => screen.getByRole("button", { name: "js" }).click());
    const input = screen.getByPlaceholderText("language");
    act(() => {
      fireEvent.change(input, { target: { value: "py" } });
    });
    act(() => editorRef?.setEditable(false));
    const option = document.querySelector(".vt-md-code-lang-option");
    if (option) {
      act(() => {
        fireEvent.mouseDown(option);
      });
    }
    expect(languages()).toEqual(["js"]);
  });
});

function languages(): Array<string | null> {
  const found: Array<string | null> = [];
  editorRef?.state.doc.descendants((node) => {
    if (node.type.name === "codeBlock") found.push(node.attrs.language as string | null);
  });
  return found;
}
