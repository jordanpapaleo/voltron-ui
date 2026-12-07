import type { Editor } from "@tiptap/core";
import { describe, expect, it } from "vitest";
import { makeEditor } from "../test/markdown-harness";
import { getEditorMarkdown } from "./extensions";

/**
 * V-ISSUE-1 (D8): underline and highlight round-trip through markdown with a
 * restricted syntax — `<u>…</u>` and `==…==` only. Note HTML stays off.
 */

/** [text, mark names] for every text node, in order. */
function runs(editor: Editor): Array<[string, string[]]> {
  const out: Array<[string, string[]]> = [];
  editor.state.doc.descendants((node) => {
    if (node.isText) out.push([node.text ?? "", node.marks.map((m) => m.type.name).sort()]);
  });
  return out;
}

/** Select the first occurrence of `text` in the document. */
function select(editor: Editor, text: string): void {
  let from = -1;
  editor.state.doc.descendants((node, pos) => {
    if (from === -1 && node.isText) {
      const i = (node.text ?? "").indexOf(text);
      if (i >= 0) from = pos + i;
    }
  });
  if (from === -1) throw new Error(`no "${text}"`);
  editor.commands.setTextSelection({ from, to: from + text.length });
}

describe("underline and highlight round-trip", () => {
  it("rich underline and highlight survive serialize → parse", () => {
    const editor = makeEditor("one two three");
    select(editor, "one");
    editor.commands.toggleUnderline();
    select(editor, "three");
    editor.commands.toggleHighlight();

    const md = getEditorMarkdown(editor);
    expect(md).toBe("<u>one</u> two ==three==");

    const reloaded = makeEditor(md);
    expect(runs(reloaded)).toEqual([
      ["one", ["underline"]],
      [" two ", []],
      ["three", ["highlight"]],
    ]);
    expect(getEditorMarkdown(reloaded)).toBe(md);
    reloaded.destroy();
    editor.destroy();
  });

  it("source <u>x</u> and ==x== load as marks", () => {
    const editor = makeEditor("a <u>x</u> b ==y== c");
    expect(runs(editor)).toEqual([
      ["a ", []],
      ["x", ["underline"]],
      [" b ", []],
      ["y", ["highlight"]],
      [" c", []],
    ]);
    editor.destroy();
  });

  it("marks nest with other inline formatting", () => {
    const editor = makeEditor("==**bold** hi== <u>*it*</u>");
    expect(runs(editor)).toEqual([
      ["bold", ["bold", "highlight"]],
      [" hi", ["highlight"]],
      [" ", []],
      ["it", ["italic", "underline"]],
    ]);
    editor.destroy();
  });

  it("<script> stays literal", () => {
    const source = "a <script>alert(1)</script> b";
    const editor = makeEditor(source);
    expect(editor.getText()).toBe("a <script>alert(1)</script> b");
    expect(editor.view.dom.querySelector("script")).toBeNull();
    editor.destroy();
  });

  it("other HTML, and <u> with attributes, stay literal", () => {
    const editor = makeEditor('<b>x</b> <u onclick="x()">y</u> <U>z</U>');
    expect(runs(editor)).toEqual([['<b>x</b> <u onclick="x()">y</u> <U>z</U>', []]]);
    editor.destroy();
  });

  it("an unclosed or spaced == stays literal", () => {
    for (const source of ["a == b", "x==y", "==open only", "== spaced =="]) {
      const editor = makeEditor(source);
      expect(runs(editor)).toEqual([[source, []]]);
      editor.destroy();
    }
  });

  it("code spans keep == and <u> literal", () => {
    const editor = makeEditor("`==x== <u>y</u>`");
    expect(runs(editor)).toEqual([["==x== <u>y</u>", ["code"]]]);
    editor.destroy();
  });

  it("literal ==x== and <u>x</u> typed as text round-trip as text", () => {
    const editor = makeEditor("");
    const text = "see ==x== and <u>y</u> and a == b and \\==z== too";
    editor.view.dispatch(editor.state.tr.insertText(text));
    const md = getEditorMarkdown(editor);
    const reloaded = makeEditor(md);
    expect(runs(reloaded)).toEqual([[text, []]]);
    expect(getEditorMarkdown(reloaded)).toBe(md);
    reloaded.destroy();
    editor.destroy();
  });
});

/** Save → reload → save, 3 cycles: every save must equal the first. */
function expectStableSaves(source: string): string {
  const first = (() => {
    const editor = makeEditor(source);
    const md = getEditorMarkdown(editor);
    editor.destroy();
    return md;
  })();
  let md = first;
  for (let i = 0; i < 3; i++) {
    const editor = makeEditor(md);
    md = getEditorMarkdown(editor);
    editor.destroy();
    expect(md).toBe(first);
  }
  return first;
}

describe("marks at the end of a container survive saves (review N-C1)", () => {
  const marks: Record<string, [string, string]> = {
    bold: ["**", "**"],
    italic: ["*", "*"],
    highlight: ["==", "=="],
    underline: ["<u>", "</u>"],
  };
  const containers: Record<string, (inline: string) => string> = {
    heading: (s) => `# ${s}`,
    "list item": (s) => `- ${s}`,
    quote: (s) => `> ${s}`,
    "task item": (s) => `- [ ] ${s}`,
    "table cell": (s) => `| h |\n| --- |\n| ${s} |`,
  };

  for (const [markName, [open, close]] of Object.entries(marks)) {
    for (const [containerName, wrap] of Object.entries(containers)) {
      for (const [shape, inline] of [
        ["alone", `${open}m${close}`],
        ["after text", `a ${open}m${close}`],
        ["before text", `${open}m${close} z`],
      ] as const) {
        it(`${markName} ${shape} in a ${containerName}`, () => {
          const source = wrap(inline);
          const saved = expectStableSaves(source);
          expect(saved).toContain(inline);
          const editor = makeEditor(saved);
          const marked = runs(editor).filter(([, names]) => names.includes(markName));
          expect(marked.map(([text]) => text)).toEqual(["m"]);
          editor.destroy();
        });
      }
    }
  }
});

describe("autolinks and == text (review N-I1, N-I2)", () => {
  it("an autolink with == and * in it is byte-stable across 3 saves", () => {
    for (const url of ["https://x.com/?sig=abc==&t=xyz==", "http://x.com/a*b*c_d_"]) {
      const saved = expectStableSaves(`see <${url}> now`);
      expect(saved).toBe(`see <${url}> now`);
      const editor = makeEditor(saved);
      expect(editor.getHTML()).toContain(`href="${url.replace(/&/g, "&amp;")}"`);
      editor.destroy();
    }
  });

  it("sig=abc==&t=xyz== in prose does not gain a space", () => {
    expect(expectStableSaves("sig=abc==&t=xyz==")).toBe("sig=abc==&t=xyz==");
  });
});

describe("marks with whitespace at their edges", () => {
  it("bold and italic move edge spaces outside the delimiters", () => {
    const editor = makeEditor("one two three");
    select(editor, "one ");
    editor.commands.toggleBold();
    select(editor, " three");
    editor.commands.toggleItalic();
    const md = getEditorMarkdown(editor);
    expect(md).toBe("**one** two *three*");
    expect(expectStableSaves(md)).toBe(md);
    editor.destroy();
  });

  it("highlight and underline with edge spaces keep every character", () => {
    const editor = makeEditor("one two three");
    select(editor, "one ");
    editor.commands.toggleHighlight();
    select(editor, " three");
    editor.commands.toggleUnderline();
    const md = getEditorMarkdown(editor);
    const reloaded = makeEditor(md);
    expect(reloaded.getText()).toBe("one two three");
    expect(expectStableSaves(md)).toBe(md);
    reloaded.destroy();
    editor.destroy();
  });
});
