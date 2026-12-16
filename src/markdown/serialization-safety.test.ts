import type { Editor } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { makeEditor } from "../test/markdown-harness";
import { getEditorMarkdown, unescapeWikiLinks } from "./extensions";

const NBSP = " ";

/** Append a word to the first paragraph whose text is `marker` (an unrelated rich edit). */
function editParagraph(editor: Editor, marker: string): void {
  let end = -1;
  editor.state.doc.descendants((node, pos) => {
    if (end === -1 && node.type.name === "paragraph" && node.textContent === marker) {
      end = pos + 1 + node.content.size;
    }
  });
  if (end === -1) throw new Error(`no paragraph "${marker}"`);
  editor.view.dispatch(editor.state.tr.insertText(" edited", end));
}

/** Text of every code block in document order. */
function codeBlockTexts(editor: Editor): string[] {
  const texts: string[] = [];
  editor.state.doc.descendants((node) => {
    if (node.type.name === "codeBlock") texts.push(node.textContent);
  });
  return texts;
}

/** Top-level node types, ignoring the empty paragraph TipTap's trailing-node plugin appends. */
function topTypes(editor: Editor): string[] {
  const types: string[] = [];
  editor.state.doc.forEach((node, _offset, i) => {
    const trailing =
      i === editor.state.doc.childCount - 1 &&
      node.type.name === "paragraph" &&
      node.content.size === 0;
    if (!trailing) types.push(node.type.name);
  });
  return types;
}

/** Text of every text block, in order. */
function blockTexts(editor: Editor): string[] {
  const texts: string[] = [];
  editor.state.doc.descendants((node) => {
    if (node.isTextblock) texts.push(node.textContent);
  });
  return texts;
}

/** Type `text` at the cursor through the view, so input rules fire. */
function typeText(editor: Editor, text: string): void {
  for (const ch of text) {
    const { from, to } = editor.state.selection;
    const handled = editor.view.someProp("handleTextInput", (f) =>
      f(editor.view, from, to, ch, () => editor.state.tr.insertText(ch, from, to)),
    );
    if (!handled) editor.view.dispatch(editor.state.tr.insertText(ch, from, to));
  }
}

/** Put the caret at the start of the text block whose text is `text`. */
function caretAtStartOf(editor: Editor, text: string): void {
  let pos = -1;
  editor.state.doc.descendants((node, p) => {
    if (pos === -1 && node.isTextblock && node.textContent === text) pos = p + 1;
  });
  if (pos === -1) throw new Error(`no text block "${text}"`);
  editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, pos)));
}

describe("V-BUG-1: blank-line preservation never rewrites code", () => {
  const cases: Record<string, { source: string; code: string }> = {
    "backtick fence": {
      source: "intro\n\n```\na\n\n\n\nb\n```\n",
      code: "a\n\n\n\nb",
    },
    "tilde fence": {
      source: "intro\n\n~~~\na\n\n\n\n\nb\n~~~\n",
      code: "a\n\n\n\n\nb",
    },
    "indented code": {
      source: "intro\n\n    a\n\n\n\n    b\n",
      code: "a\n\n\n\nb",
    },
    "list-nested fence": {
      source: "intro\n\n- item\n\n  ```\n  a\n\n\n\n  b\n  ```\n",
      code: "a\n\n\n\nb",
    },
    "blockquoted fence": {
      source: "intro\n\n> ```\n> a\n>\n>\n>\n> b\n> ```\n",
      code: "a\n\n\n\nb",
    },
  };

  for (const [name, { source, code }] of Object.entries(cases)) {
    it(`preserves 3+ blank lines inside ${name} byte-for-byte after an unrelated edit`, () => {
      const editor = makeEditor(source);
      expect(codeBlockTexts(editor)).toEqual([code]);

      editParagraph(editor, "intro");
      const md = getEditorMarkdown(editor);

      expect(md).toContain("intro edited");
      expect(md).not.toContain(NBSP);
      const reloaded = makeEditor(md);
      expect(codeBlockTexts(reloaded)).toEqual([code]);
      reloaded.destroy();
      editor.destroy();
    });
  }

  it("still preserves extra blank paragraphs in prose", () => {
    const editor = makeEditor("a\n\n\n\nb\n");
    let empties = 0;
    editor.state.doc.forEach((node) => {
      if (node.type.name === "paragraph" && node.textContent.trim() === "") empties++;
    });
    expect(empties).toBe(2);

    editParagraph(editor, "a");
    const md = getEditorMarkdown(editor);
    expect(md.split(NBSP).length - 1).toBe(2);
    editor.destroy();
  });

  it("preserves prose blank runs that follow a code block", () => {
    const editor = makeEditor("```\nx\n```\n\n\n\nafter\n");
    expect(codeBlockTexts(editor)).toEqual(["x"]);
    let empties = 0;
    editor.state.doc.forEach((node) => {
      if (node.type.name === "paragraph" && node.textContent.trim() === "") empties++;
    });
    expect(empties).toBe(2);
    editor.destroy();
  });
});

describe("V-BUG-2: typing a checkbox marker converts only the current item", () => {
  it("[ ] in the middle item of a 3-item bullet list converts only that item", () => {
    const editor = makeEditor("- one\n- two\n- three\n");
    caretAtStartOf(editor, "two");
    typeText(editor, "[ ] ");

    expect(topTypes(editor)).toEqual(["bulletList", "taskList", "bulletList"]);
    expect(blockTexts(editor).filter(Boolean)).toEqual(["one", "two", "three"]);

    const task = editor.state.doc.child(1).firstChild;
    expect(task?.type.name).toBe("taskItem");
    expect(task?.attrs.checked).toBe(false);

    // The caret stays in the converted item.
    expect(editor.state.selection.$from.parent.textContent).toBe("two");
    expect(editor.state.selection.$from.node(-1).type.name).toBe("taskItem");

    expect(getEditorMarkdown(editor)).toBe("- one\n\n- [ ] two\n\n- three");
    editor.destroy();
  });

  it("[x] at the start of a non-empty item keeps its content and sets checked", () => {
    const editor = makeEditor("- buy milk\n");
    caretAtStartOf(editor, "buy milk");
    typeText(editor, "[x] ");

    expect(topTypes(editor)).toEqual(["taskList"]);
    const task = editor.state.doc.child(0).firstChild;
    expect(task?.type.name).toBe("taskItem");
    expect(task?.attrs.checked).toBe(true);
    expect(blockTexts(editor).filter(Boolean)).toEqual(["buy milk"]);
    expect(editor.state.selection.$from.parent.textContent).toBe("buy milk");
    editor.destroy();
  });

  it("keeps nested children of the converted item", () => {
    const editor = makeEditor("- one\n- two\n  - child\n- three\n");
    caretAtStartOf(editor, "two");
    typeText(editor, "[ ] ");

    expect(blockTexts(editor).filter(Boolean)).toEqual(["one", "two", "child", "three"]);
    const task = editor.state.doc.child(1).firstChild;
    expect(task?.type.name).toBe("taskItem");
    expect(task?.child(1).type.name).toBe("bulletList");
    editor.destroy();
  });

  /** Serialize, then reload and re-serialize twice: the text must not drift. */
  function expectStable(md: string): void {
    let current = md;
    for (let i = 0; i < 2; i++) {
      const reloaded = makeEditor(current);
      const next = getEditorMarkdown(reloaded);
      reloaded.destroy();
      expect(next).toBe(md);
      current = next;
    }
  }

  for (const [which, text] of [
    ["first", "one"],
    ["middle", "two"],
    ["last", "three"],
  ] as const) {
    it(`converting the ${which} item saves markdown that reloads stably`, () => {
      const editor = makeEditor("- one\n- two\n- three\n");
      caretAtStartOf(editor, text);
      typeText(editor, "[ ] ");
      const md = getEditorMarkdown(editor);
      expect(md).not.toContain("\\[");
      expectStable(md);
      const reloaded = makeEditor(md);
      expect(blockTexts(reloaded).filter(Boolean)).toEqual(["one", "two", "three"]);
      reloaded.destroy();
      editor.destroy();
    });
  }

  it("a hand-written mixed bullet/task list reloads stably", () => {
    const editor = makeEditor("- one\n- [ ] two\n- three\n");
    expect(topTypes(editor)).toEqual(["bulletList", "taskList", "bulletList"]);
    expect(blockTexts(editor).filter(Boolean)).toEqual(["one", "two", "three"]);
    expectStable(getEditorMarkdown(editor));
    editor.destroy();
  });

  it("converting items one by one joins them into one task list", () => {
    const editor = makeEditor("- one\n- two\n");
    caretAtStartOf(editor, "one");
    typeText(editor, "[ ] ");
    caretAtStartOf(editor, "two");
    typeText(editor, "[x] ");
    expect(topTypes(editor)).toEqual(["taskList"]);
    const md = getEditorMarkdown(editor);
    expect(md).toBe("- [ ] one\n\n- [x] two");
    expectStable(md);
    editor.destroy();
  });

  it("leaves an ordered list item alone (bullet lists only)", () => {
    const editor = makeEditor("1. one\n2. two\n");
    caretAtStartOf(editor, "two");
    typeText(editor, "[ ] ");
    expect(topTypes(editor)).toEqual(["orderedList"]);
    expect(blockTexts(editor).filter(Boolean)).toEqual(["one", "[ ] two"]);
    editor.destroy();
  });

  it("an empty item still becomes an empty task item", () => {
    const editor = makeEditor("- one\n- x\n");
    caretAtStartOf(editor, "x");
    // Clear "x" so the item is empty, then type the marker.
    const { from } = editor.state.selection;
    editor.view.dispatch(editor.state.tr.delete(from, from + 1));
    typeText(editor, "[ ] ");

    expect(topTypes(editor)).toEqual(["bulletList", "taskList"]);
    expect(blockTexts(editor).filter(Boolean)).toEqual(["one"]);
    editor.destroy();
  });
});

describe("V-BUG-3: wiki-link healing is container-aware", () => {
  it("leaves \\[\\[ untouched inside a > fenced code block", () => {
    const src = "> ```\n> \\[\\[A\\]\\]\n> ```\n\nafter \\[\\[B\\]\\]";
    expect(unescapeWikiLinks(src)).toBe("> ```\n> \\[\\[A\\]\\]\n> ```\n\nafter [[B]]");
  });

  it("leaves \\[\\[ untouched inside a list-nested fence", () => {
    const src = "- item\n\n  ```\n  \\[\\[A\\]\\]\n  ```\n\n- \\[\\[B\\]\\]";
    expect(unescapeWikiLinks(src)).toBe("- item\n\n  ```\n  \\[\\[A\\]\\]\n  ```\n\n- [[B]]");
  });

  it("leaves \\[\\[ untouched inside a fence nested in a list inside a blockquote", () => {
    const src = "> - item\n>   ~~~\n>   \\[\\[A\\]\\]\n>   ~~~\n> \\[\\[B\\]\\]";
    expect(unescapeWikiLinks(src)).toBe("> - item\n>   ~~~\n>   \\[\\[A\\]\\]\n>   ~~~\n> [[B]]");
  });

  it("leaves \\[\\[ untouched inside a double-backtick code span containing a backtick", () => {
    const src = "use ``a`\\[\\[b`` and \\[\\[C\\]\\]";
    expect(unescapeWikiLinks(src)).toBe("use ``a`\\[\\[b`` and [[C]]");
  });

  it("does not treat an unmatched backtick run as a code span", () => {
    const src = "a ``` b \\[\\[C\\]\\] ` d";
    expect(unescapeWikiLinks(src)).toBe("a ``` b [[C]] ` d");
  });

  it("still heals \\[\\[ in prose and in blockquoted prose", () => {
    expect(unescapeWikiLinks("see \\[\\[A\\]\\]")).toBe("see [[A]]");
    expect(unescapeWikiLinks("> see \\[\\[A\\]\\]")).toBe("> see [[A]]");
  });

  it("round-trips a blockquoted fence with escaped brackets through the editor", () => {
    const source = "> ```\n> const re = /\\[\\[/;\n> ```\n";
    const editor = makeEditor(source);
    expect(codeBlockTexts(editor)).toEqual(["const re = /\\[\\[/;"]);
    const md = getEditorMarkdown(editor);
    expect(md).toContain("const re = /\\[\\[/;");
    editor.destroy();
  });
});

describe("trailing structure round-trips without a placeholder line", () => {
  const cases: Record<string, string> = {
    "bullet list": "intro\n\n- a\n- b",
    "task list": "intro\n\n- [ ] a\n\n- [x] b",
    "fenced code": "intro\n\n```js\nconst x = 1;\n```",
    table: "intro\n\n| h | i |\n| --- | --- |\n| 1 | 2 |",
    blockquote: "intro\n\n> quoted",
  };

  for (const [name, source] of Object.entries(cases)) {
    it(`a document ending in a ${name}, edited elsewhere, saves no trailing NBSP line`, () => {
      const editor = makeEditor(source);
      // The serializer's own output before any edit (a table ends in "\n").
      const before = getEditorMarkdown(editor);
      editParagraph(editor, "intro");
      // The editor keeps a trailing empty paragraph so the caret can leave the block.
      const last = editor.state.doc.lastChild;
      expect(last?.type.name).toBe("paragraph");
      expect(last?.content.size).toBe(0);

      const md = getEditorMarkdown(editor);
      expect(md).not.toContain(NBSP);
      expect(md).toBe(before.replace("intro", "intro edited"));
      editor.destroy();
    });
  }

  it("keeps a trailing paragraph the user typed into", () => {
    const editor = makeEditor("- a");
    // Any transaction lets the trailing-node plugin add its paragraph; type into it.
    editor.view.dispatch(editor.state.tr.setMeta("poke", true));
    expect(editor.state.doc.lastChild?.type.name).toBe("paragraph");
    editor.view.dispatch(editor.state.tr.insertText("tail", editor.state.doc.content.size - 1));
    expect(getEditorMarkdown(editor)).toBe("- a\n\ntail");
    editor.destroy();
  });

  it("keeps placeholder paragraphs that came from the source", () => {
    const editor = makeEditor("a\n\n\n\nb");
    editParagraph(editor, "a");
    expect(getEditorMarkdown(editor).split(NBSP).length - 1).toBe(2);
    editor.destroy();
  });
});

describe("review C2: healing never touches code inside a fence", () => {
  it("a `- ```` line inside a fence does not close it", () => {
    const src = "```\n- ```\n\\[\\[x\\]\\]\n```\nafter \\[\\[y\\]\\]";
    expect(unescapeWikiLinks(src)).toBe("```\n- ```\n\\[\\[x\\]\\]\n```\nafter [[y]]");
  });

  it("a deeply indented ``` line inside a fence does not close it", () => {
    const src = "```\n    ```\n\\[\\[x\\]\\]\n```";
    expect(unescapeWikiLinks(src)).toBe(src);
  });

  it("a code block showing markdown keeps re = /\\[\\[/ through a save", () => {
    const source = "```md\n- ```\nre = /\\[\\[/\n```\n";
    const editor = makeEditor(source);
    expect(codeBlockTexts(editor)).toEqual(["- ```\nre = /\\[\\[/"]);
    const md = getEditorMarkdown(editor);
    expect(md).toContain("re = /\\[\\[/");
    const reloaded = makeEditor(md);
    expect(codeBlockTexts(reloaded)).toEqual(["- ```\nre = /\\[\\[/"]);
    reloaded.destroy();
    editor.destroy();
  });

  it("a list-nested fence still closes at its own indent", () => {
    const src = "- item\n\n  ```\n  - ```\n  \\[\\[A\\]\\]\n  ```\n\n- \\[\\[B\\]\\]";
    expect(unescapeWikiLinks(src)).toBe(
      "- item\n\n  ```\n  - ```\n  \\[\\[A\\]\\]\n  ```\n\n- [[B]]",
    );
  });
});

describe("review I2/I3: code block contents survive repeated saves", () => {
  /** Save and reload `times` times; return the code block texts each time. */
  function cycle(source: string, times = 3): string[][] {
    const seen: string[][] = [];
    let md = source;
    for (let i = 0; i < times; i++) {
      const editor = makeEditor(md);
      seen.push(codeBlockTexts(editor));
      editParagraph(editor, "p");
      md = getEditorMarkdown(editor).replace("p edited", "p");
      editor.destroy();
    }
    return seen;
  }

  it("trailing blank lines inside a code block are kept on every save", () => {
    const seen = cycle("p\n\n```\na\n\n\n\n```\n");
    expect(seen).toEqual([["a\n\n\n"], ["a\n\n\n"], ["a\n\n\n"]]);
  });

  it("a code block containing a ``` line keeps it (longer fence)", () => {
    const seen = cycle("p\n\n````md\n```js\nx\n```\n````\n");
    expect(seen).toEqual([["```js\nx\n```"], ["```js\nx\n```"], ["```js\nx\n```"]]);
  });

  it("a ~~~ fence containing ``` keeps its content", () => {
    const seen = cycle("p\n\n~~~\na\n```\nb\n~~~\n");
    expect(seen).toEqual([["a\n```\nb"], ["a\n```\nb"], ["a\n```\nb"]]);
  });

  it("ordinary and empty code blocks are written as before", () => {
    const editor = makeEditor("p\n\n```js\nconst x = 1;\n```\n\n```\n```");
    editParagraph(editor, "p");
    expect(getEditorMarkdown(editor)).toBe("p edited\n\n```js\nconst x = 1;\n```\n\n```\n```");
    editor.destroy();
  });
});

describe("review wave 2: older round-trip gaps", () => {
  function saves(source: string, times = 3): string[] {
    const out: string[] = [];
    let md = source;
    for (let i = 0; i < times; i++) {
      const editor = makeEditor(md);
      md = getEditorMarkdown(editor);
      editor.destroy();
      out.push(md);
    }
    return out;
  }

  it("an ordered list with a checkbox item stays an ordered list with all its text", () => {
    const source = "1. [ ] one\n2. two";
    const editor = makeEditor(source);
    expect(topTypes(editor)).toEqual(["orderedList"]);
    expect(blockTexts(editor)).toEqual(["[ ] one", "two"]);
    editor.destroy();
    const out = saves(source);
    expect(new Set(out).size).toBe(1);
    const reloaded = makeEditor(out[0]);
    expect(topTypes(reloaded)).toEqual(["orderedList"]);
    expect(blockTexts(reloaded)).toEqual(["[ ] one", "two"]);
    reloaded.destroy();
  });

  it("a code block that is the first thing in a list item stays in the list", () => {
    const source = "- ```js\n  x\n  ```\n- after";
    const editor = makeEditor(source);
    expect(topTypes(editor)).toEqual(["bulletList"]);
    expect(codeBlockTexts(editor)).toEqual(["x"]);
    editor.destroy();
    const out = saves(source);
    expect(new Set(out).size).toBe(1);
    const reloaded = makeEditor(out[0]);
    expect(topTypes(reloaded)).toEqual(["bulletList"]);
    expect(codeBlockTexts(reloaded)).toEqual(["x"]);
    expect(blockTexts(reloaded).filter(Boolean)).toEqual(["x", "after"]);
    reloaded.destroy();
  });

  it("a code block holding only blank lines keeps them", () => {
    const source = "```\n\n\n```";
    const editor = makeEditor(source);
    expect(codeBlockTexts(editor)).toEqual(["\n"]);
    editor.destroy();
    const out = saves(source);
    expect(new Set(out).size).toBe(1);
    const reloaded = makeEditor(out[0]);
    expect(codeBlockTexts(reloaded)).toEqual(["\n"]);
    reloaded.destroy();
  });
});
