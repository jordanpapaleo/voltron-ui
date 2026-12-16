import { Editor } from "@tiptap/core";
import CodeBlockLowlight from "@tiptap/extension-code-block-lowlight";
import { describe, expect, it } from "vitest";
import { makeEditor } from "../test/markdown-harness";
import { getEditorMarkdown, markdownExtensions } from "./extensions";
import { lowlight } from "./lowlight";

/**
 * Save → reload → save stability for serializer bugs found by the wave-3
 * review (lane-A-review-3.md, C-1 and C-2), and for the per-editor serializer
 * that replaced the global prototype patch.
 */

function load<T>(markdown: string, f: (editor: Editor) => T): T {
  const editor = makeEditor(markdown);
  try {
    return f(editor);
  } finally {
    editor.destroy();
  }
}

/** The first save, then 3 more save → reload → save cycles that must all equal it. */
function saves(source: string): string[] {
  const out = [load(source, getEditorMarkdown)];
  for (let i = 0; i < 3; i++) out.push(load(out[out.length - 1], getEditorMarkdown));
  return out;
}

/** The loaded document, without the trailing scaffold paragraph TipTap may add. */
function docJson(markdown: string): unknown {
  return load(markdown, (editor) => editor.getJSON());
}

// Keep this block first: it checks the first serialization in a fresh module.
describe("each editor gets its own serializer, before it mounts", () => {
  const source = "- **b**\n\n# a *i*";

  it("a headless editor's very first save keeps marks at the end of blocks", () => {
    const editor = new Editor({
      extensions: markdownExtensions(CodeBlockLowlight.configure({ lowlight })),
      content: source,
    });
    try {
      expect(getEditorMarkdown(editor)).toBe(source);
    } finally {
      editor.destroy();
    }
  });

  it("replaces serialize on the editor's own serializer, not on a shared class", () => {
    type Storage = { markdown: { serializer: { serialize: unknown } } };
    const a = makeEditor(source);
    const b = makeEditor(source);
    try {
      const sa = (a.storage as unknown as Storage).markdown.serializer;
      const sb = (b.storage as unknown as Storage).markdown.serializer;
      expect(Object.hasOwn(sa, "serialize")).toBe(true);
      expect(sa.serialize).not.toBe(sb.serialize);
    } finally {
      a.destroy();
      b.destroy();
    }
  });
});

describe("C-1: a hard break keeps its text in its own block", () => {
  // [name, source, exact first save]
  const cases: Array<[string, string, string]> = [
    ["first paragraph", "para\\\nnext", "para\\\nnext"],
    ["after a heading", "# h\n\npara\\\nnext", "# h\n\npara\\\nnext"],
    ["second paragraph", "a\n\nb\\\nc", "a\n\nb\\\nc"],
    ["two-space break after a heading", "# h\n\npara  \nnext", "# h\n\npara\\\nnext"],
    ["two breaks in one paragraph", "# h\n\na\\\nb\\\nc", "# h\n\na\\\nb\\\nc"],
    ["after a rule", "---\n\na\\\nb", "---\n\na\\\nb"],
    ["in a quote, two spaces", "> a  \n> b", "> a\\\n> b"],
    ["in a quote, backslash", "> a\\\n> b", "> a\\\n> b"],
    ["second paragraph of a quote", "> p\n>\n> a\\\n> b", "> p\n>\n> a\\\n> b"],
    ["second list item", "- x\n- a\\\n  b", "- x\n- a\\\n  b"],
    ["first list item", "- a\\\n  b", "- a\\\n  b"],
    ["ordered list item", "1. x\n2. a\\\n   b", "1. x\n2. a\\\n   b"],
    // Task lists are always written loose (existing behaviour).
    ["task item", "- [ ] x\n- [ ] a\\\n  b", "- [ ] x\n\n- [ ] a\\\n  b"],
    ["quoted list", "> - x\n> - a\\\n>   b", "> - x\n> - a\\\n>   b"],
    ["inside bold", "# h\n\n**a\\\nb**", "# h\n\n**a\\\nb**"],
    ["inside highlight", "# h\n\n==a\\\nb==", "# h\n\n==a\\\nb=="],
    ["inside underline", "# h\n\n<u>a\\\nb</u>", "# h\n\n<u>a\\\nb</u>"],
    ["inside a link", "# h\n\n[a\\\nb](https://x.y)", "# h\n\n[a\\\nb](https://x.y)"],
    ["after a table", "| h |\n| --- |\n| c |\n\na\\\nb", "| h |\n| --- |\n| c |\n\na\\\nb"],
    [
      "URL lines after a heading",
      "# h\n\nhttps://x.y/a  \nhttps://x.y/b",
      "# h\n\nhttps://x.y/a\\\nhttps://x.y/b",
    ],
  ];

  for (const [name, source, expected] of cases) {
    it(`${name}: written in place and byte-stable`, () => {
      const out = saves(source);
      expect(out[0]).toBe(expected);
      for (const later of out.slice(1)) expect(later).toBe(expected);
      // Nothing moved between blocks: the reload is the same document.
      expect(docJson(out[0])).toEqual(docJson(source));
    });
  }

  for (const typed of ["# b", "- b", "+ b", "1. b", "* b"]) {
    it(`text after a break that starts with \`${typed}\` stays in the paragraph`, () => {
      const saved = load("# h\n\na", (editor) => {
        editor.commands.setTextSelection(editor.state.doc.content.size - 1);
        editor.commands.setHardBreak();
        editor.commands.insertContent({ type: "text", text: typed });
        return getEditorMarkdown(editor);
      });
      const out = saves(saved);
      expect(new Set(out).size).toBe(1);
      expect(out[0]).toBe(saved);
      const blocks = load(saved, (editor) =>
        editor.state.doc.content.content.map((n) => [n.type.name, n.textContent]),
      );
      expect(blocks).toEqual([
        ["heading", "h"],
        ["paragraph", `a${typed}`],
      ]);
    });
  }

  it("a trailing hard break is still dropped", () => {
    const out = load("# h\n\na", (editor) => {
      editor.commands.setTextSelection(editor.state.doc.content.size - 1);
      editor.commands.setHardBreak();
      return getEditorMarkdown(editor);
    });
    expect(out).toBe("# h\n\na");
  });
});

describe("C-2: a pipe in a table cell is escaped", () => {
  it("escaped pipes in code and text survive repeated saves", () => {
    const source =
      "| field | values |\n| --- | --- |\n| `participation` | `active` \\| `paused` — y \\| z |";
    const out = saves(source);
    // A table is written with a trailing newline (existing behaviour).
    expect(out).toEqual([1, 2, 3, 4].map(() => `${source}\n`));
    const cells = load(out[3], (editor) => {
      const texts: string[] = [];
      editor.state.doc.descendants((node) => {
        if (node.type.name === "tableCell" || node.type.name === "tableHeader")
          texts.push(node.textContent);
      });
      return texts;
    });
    expect(cells).toEqual(["field", "values", "participation", "active | paused — y | z"]);
  });

  it("a pipe inside a code span in a cell is escaped too", () => {
    const source = "| h |\n| --- |\n| `a \\| b` |";
    const out = saves(source);
    expect(out).toEqual([1, 2, 3, 4].map(() => `${source}\n`));
    const code = load(source, (editor) => editor.state.doc.textContent);
    expect(code).toContain("a | b");
  });

  it("a backslash before a pipe in a cell keeps both", () => {
    const source = "| h |\n| --- |\n| a \\\\\\| b |";
    const text = load(source, (editor) => editor.state.doc.textContent);
    expect(text).toContain("a \\| b");
    const out = saves(source);
    expect(new Set(out).size).toBe(1);
    expect(load(out[3], (editor) => editor.state.doc.textContent)).toBe(text);
  });

  it("a pipe outside a table is not escaped", () => {
    expect(saves("text with | pipe and `a|b`")[0]).toBe("text with | pipe and `a|b`");
  });
});

// Found by the read-only vault probe for this fix (judgement-tdd.md): an image
// on its own line is a block node, and the image serializer wrote no block end,
// so the next block was glued onto the same line.
describe("a block image ends its block", () => {
  const cases: Array<[string, string]> = [
    ["before a paragraph", "before\n\n![a](x.png)\n\nafter"],
    ["images then a heading", "![a](x.png)\n\n![b](y.png)\n\n### h"],
    ["in a quote", "> ![a](x.png)\n>\n> b"],
    ["last in the document", "a\n\n![a](x.png)"],
  ];
  for (const [name, source] of cases) {
    it(`${name}: written in place and byte-stable`, () => {
      const out = saves(source);
      expect(out).toEqual([source, source, source, source]);
      expect(docJson(out[0])).toEqual(docJson(source));
    });
  }

  it("an image inside text (split into its own block on load) is written as one, stably", () => {
    expect(saves("a ![i](x.png) b")).toEqual(Array(4).fill("a\n\n![i](x.png)\n\nb"));
  });
});
