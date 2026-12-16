import {
  type AnyExtension,
  type Editor,
  Extension,
  InputRule,
  type Mark,
  mergeAttributes,
  type Node as TiptapNode,
} from "@tiptap/core";
import Highlight from "@tiptap/extension-highlight";
import Image, { type ImageOptions } from "@tiptap/extension-image";
import Paragraph from "@tiptap/extension-paragraph";
import { Table } from "@tiptap/extension-table";
import TableCell from "@tiptap/extension-table-cell";
import TableHeader from "@tiptap/extension-table-header";
import TableRow from "@tiptap/extension-table-row";
import TaskItem from "@tiptap/extension-task-item";
import TaskList from "@tiptap/extension-task-list";
import { Fragment, type Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import StarterKit from "@tiptap/starter-kit";
import taskListPlugin from "markdown-it-task-lists";
import { MarkdownSerializerState } from "prosemirror-markdown";
import { Markdown } from "tiptap-markdown";
import { highlightCanOpen, highlightCloseAt, underlineCloseAt } from "./inline-delimiters";

/**
 * Framework-free editor building blocks used by MarkdownEditor (ported from
 * Helm's note editor).
 *
 * These live in their own module so the tests can import and exercise the
 * *real* implementations instead of mirroring copies. Nothing here depends on
 * React or Tauri.
 */

/** Non-breaking space used as the placeholder that survives markdown round-trips. */
const NBSP = " ";

/** Block tokens whose lines are verbatim content, never prose. */
const VERBATIM_BLOCK_TOKENS = new Set(["fence", "code_block", "html_block"]);

/**
 * Turn each run of 3+ newlines into NBSP placeholder paragraphs, but only where
 * the run is prose. A run inside a fenced, indented or HTML block (at any
 * nesting depth: blockquote, list item) is real content and is left
 * byte-for-byte alone. Code ranges come from a scratch block parse of the same
 * source, so container rules (lazy continuation, list indents, `>` prefixes)
 * are exactly markdown-it's own.
 *
 * @param src - Normalized markdown source (markdown-it has already mapped CRLF to LF)
 * @param md - The markdown-it instance, used for the scratch block parse
 * @returns The source with prose blank runs expanded
 */
// biome-ignore lint/suspicious/noExplicitAny: markdown-it instance type not exported by tiptap-markdown
function expandBlankLinesOutsideCode(src: string, md: any): string {
  if (!/\n{3,}/.test(src)) return src;

  // [startLine, endLine) ranges of verbatim blocks.
  const verbatim: Array<[number, number]> = [];
  const tokens: Array<{ type: string; map: [number, number] | null }> = [];
  md.block.parse(src, md, {}, tokens);
  for (const token of tokens) {
    if (VERBATIM_BLOCK_TOKENS.has(token.type) && token.map) verbatim.push(token.map);
  }

  let line = 0;
  let scanned = 0;
  return src.replace(/\n{3,}/g, (match: string, offset: number) => {
    for (let i = scanned; i < offset; i++) if (src.charCodeAt(i) === 10) line++;
    scanned = offset;
    // The run's first newline ends line `line`; the blank lines it creates are
    // line + 1 .. line + match.length - 1.
    const firstBlank = line + 1;
    const lastBlank = line + match.length - 1;
    const touchesCode = verbatim.some(([start, end]) => firstBlank < end && lastBlank >= start);
    if (touchesCode) return match;
    return `\n\n${`${NBSP}\n\n`.repeat(match.length - 2)}`;
  });
}

// Extends Paragraph to preserve blank lines (empty paragraphs) through markdown round-trips.
// Empty paragraphs are serialized as a single NBSP character so markdown-it doesn't collapse
// them, and a preprocessor restores them when parsing content that has extra blank lines.
export const ParagraphMarkdown = Paragraph.extend({
  addStorage() {
    return {
      markdown: {
        // biome-ignore lint/suspicious/noExplicitAny: tiptap-markdown serializer types are not exported
        serialize(state: any, node: any, parent: any, index: number) {
          const empty = node.childCount === 0 || node.textContent === NBSP;
          // TipTap's trailing-node plugin keeps an empty paragraph after a
          // document that ends in a list, code block, table or quote, so the
          // caret can leave it. That paragraph is editor scaffolding, not
          // content: writing it would add an NBSP line to the file on every
          // save. Skip it. (An empty paragraph after another paragraph is a
          // real blank line and is still written.)
          if (
            empty &&
            parent?.type?.name === "doc" &&
            index > 0 &&
            index === parent.childCount - 1 &&
            parent.child(index - 1).type.name !== "paragraph"
          ) {
            return;
          }
          // The empty first paragraph the parser adds before a code block that
          // starts a list item (see the codeBlock `updateDOM`): not content.
          if (
            empty &&
            index === 0 &&
            parent?.type?.name === "listItem" &&
            parent.childCount > 1 &&
            parent.child(1).type.name === "codeBlock"
          ) {
            return;
          }
          if (empty) {
            state.write(NBSP); // NBSP placeholder — survives markdown round-trip
          } else {
            state.renderInline(node);
          }
          state.closeBlock(node);
        },
        parse: {
          // biome-ignore lint/suspicious/noExplicitAny: markdown-it instance type not exported by tiptap-markdown
          setup(md: any) {
            if (!md.__blankLinesAdded) {
              // Convert runs of 3+ newlines (extra blank lines) into NBSP placeholder paragraphs
              // so they survive the markdown-it block parser which collapses multiple blank lines.
              // biome-ignore lint/suspicious/noExplicitAny: markdown-it core ruler state not exported
              md.core.ruler.before("block", "preserve-blank-lines", (state: any) => {
                state.src = expandBlankLinesOutsideCode(state.src, state.md);
              });
              md.__blankLinesAdded = true;
            }
          },
        },
      },
    };
  },
});

// Give the user a text slot between/around back-to-back code blocks.
// When two code blocks are adjacent there is no paragraph between them, so a
// cursor can't land there and content can't be inserted. Pressing ArrowDown at
// the end of a code block whose next sibling is another code block (or that sits
// at the end of the doc) inserts an empty paragraph after it; ArrowUp at the
// start of a code block whose previous sibling is another code block (or that is
// the first node) inserts one before it. All other cases return false so normal
// arrow navigation is untouched. Pairs with the .ProseMirror-gapcursor CSS in
// styles.css that makes the click-between gap visible.
export const CodeBlockGapCursor = Extension.create({
  name: "codeBlockGapCursor",
  addKeyboardShortcuts() {
    const insertParagraph = (editor: Editor, side: "before" | "after"): boolean => {
      const { state } = editor;
      const { $from, empty } = state.selection;
      if (!empty) return false;
      if ($from.parent.type.name !== "codeBlock") return false;

      // Only act at the very start (ArrowUp) or very end (ArrowDown) of the block,
      // so mid-block arrow presses navigate lines normally.
      const atStart = $from.parentOffset === 0;
      const atEnd = $from.parentOffset === $from.parent.content.size;
      if (side === "before" && !atStart) return false;
      if (side === "after" && !atEnd) return false;

      const codeBlockDepth = $from.depth;
      const index = $from.index(codeBlockDepth - 1);
      const parent = $from.node(codeBlockDepth - 1);
      const sibling =
        side === "before" ? parent.maybeChild(index - 1) : parent.maybeChild(index + 1);
      const siblingIsCodeBlock = sibling?.type.name === "codeBlock";
      const atDocEdge = side === "before" ? index === 0 : index === parent.childCount - 1;

      // Bail unless default navigation would otherwise trap the user: an adjacent
      // code block leaves no landing slot, and a code block at the doc edge has none.
      if (!siblingIsCodeBlock && !atDocEdge) return false;

      const insertPos =
        side === "before" ? $from.before(codeBlockDepth) : $from.after(codeBlockDepth);
      return editor.commands.command(({ tr, dispatch }) => {
        const paragraph = state.schema.nodes.paragraph.create();
        tr.insert(insertPos, paragraph);
        // Cursor lands inside the new empty paragraph (insertPos + 1 = its content start).
        tr.setSelection(TextSelection.create(tr.doc, insertPos + 1));
        dispatch?.(tr);
        return true;
      });
    };

    return {
      ArrowDown: ({ editor }) => insertParagraph(editor, "after"),
      ArrowUp: ({ editor }) => insertParagraph(editor, "before"),
    };
  },
});

/**
 * Handle a plain-text paste. Inside a code block the text is inserted verbatim
 * (tiptap-markdown's clipboardTextParser would otherwise re-parse braces/newlines
 * as document structure and spill content out of the block). Elsewhere it routes
 * through the markdown clipboardTextParser, falling back to a literal insert.
 *
 * Returns true when it handled the paste (the caller should then preventDefault).
 */
export function handleTextPaste(view: EditorView, text: string | undefined): boolean {
  if (!text) return false;

  // Inside a code block: paste verbatim, preserving newlines/indentation.
  if (view.state.selection.$from.parent.type.name === "codeBlock") {
    view.dispatch(view.state.tr.insertText(text));
    return true;
  }

  // Otherwise let tiptap-markdown's clipboardTextParser interpret the text,
  // bypassing ProseMirror's default which would prefer text/html.
  let handled = false;
  // biome-ignore lint/suspicious/noExplicitAny: ProseMirror someProp callback is untyped
  view.someProp("clipboardTextParser", (f: any) => {
    const slice = f(text, view.state.selection.$from, false, view);
    if (slice) {
      view.dispatch(view.state.tr.replaceSelection(slice));
      handled = true;
    }
    return !!slice;
  });
  if (!handled) view.dispatch(view.state.tr.insertText(text));
  return true;
}

// tiptap-markdown calls parse.setup(md) on every parse() call (initial load, paste, setContent).
// We use this to register markdown-it-task-lists once on the md instance.
// setup runs inside parser.parse() so the md instance already exists.
export const TaskListMarkdown = TaskList.extend({
  addInputRules() {
    return [
      // When "[ ] " or "[x] " is typed at the start of a bulletList item, convert it
      // to a taskList item. The "- " prefix already created a bulletList via StarterKit's
      // input rule, so we match only the checkbox portion here.
      new InputRule({
        find: /^\[([xX ]?)\]\s$/,
        handler: ({ state, range, match }) => {
          const checked = match[1]?.toLowerCase() === "x";
          const { $from } = state.selection;
          const taskListType = state.schema.nodes.taskList;
          const taskItemType = state.schema.nodes.taskItem;
          const listItemType = state.schema.nodes.listItem;
          const bulletListType = state.schema.nodes.bulletList;
          if (!taskListType || !taskItemType || !listItemType || !bulletListType) return null;

          // Only fire in the first text block of a bulletList's listItem: the
          // marker has to sit at the very start of the item.
          // Ordered lists are deliberately excluded: `1. [ ] ` stays literal
          // text, because task lists serialize as `- ` bullets and converting
          // would silently change the list type.
          const itemDepth = $from.depth - 1;
          if (itemDepth < 1) return null;
          const item = $from.node(itemDepth);
          const list = $from.node(itemDepth - 1);
          if (item.type !== listItemType || list.type !== bulletListType) return null;
          if ($from.index(itemDepth) !== 0) return null;

          // The item's content minus the typed marker. The rule fires before the
          // final space is inserted, so the marker in the doc is `range`.
          const markerFrom = range.from - $from.start();
          const markerTo = range.to - $from.start();
          const firstBlock = item.firstChild;
          if (!firstBlock) return null;
          const strippedBlock = firstBlock.copy(
            firstBlock.content.cut(0, markerFrom).append(firstBlock.content.cut(markerTo)),
          );
          const itemContent = item.content.replaceChild(0, strippedBlock);
          if (!taskItemType.validContent(itemContent)) return null;
          const taskItem = taskItemType.create({ checked }, itemContent);

          // Split the list at this item: earlier siblings stay a bullet list,
          // the item becomes a task list, later siblings stay a bullet list. A
          // task list right before or after (from converting a neighbour) is
          // joined, so items converted one by one end up in one task list.
          const index = $from.index(itemDepth - 1);
          const before: (typeof item)[] = [];
          const after: (typeof item)[] = [];
          list.forEach((child, _offset, i) => {
            if (i < index) before.push(child);
            else if (i > index) after.push(child);
          });

          let from = $from.before(itemDepth - 1);
          let to = $from.after(itemDepth - 1);
          const container = $from.node(itemDepth - 2);
          const listIndex = $from.index(itemDepth - 2);
          const tasksBefore: (typeof item)[] = [];
          const tasksAfter: (typeof item)[] = [];
          const prev = listIndex > 0 ? container.child(listIndex - 1) : null;
          if (!before.length && prev?.type === taskListType) {
            prev.forEach((child) => {
              tasksBefore.push(child);
            });
            from -= prev.nodeSize;
          }
          const next = listIndex + 1 < container.childCount ? container.child(listIndex + 1) : null;
          if (!after.length && next?.type === taskListType) {
            next.forEach((child) => {
              tasksAfter.push(child);
            });
            to += next.nodeSize;
          }

          const replacement = [];
          if (before.length) replacement.push(bulletListType.create(list.attrs, before));
          replacement.push(taskListType.create(null, [...tasksBefore, taskItem, ...tasksAfter]));
          if (after.length) replacement.push(bulletListType.create(list.attrs, after));

          const { tr } = state;
          tr.replaceWith(from, to, replacement);

          // Caret: where the marker was, in the converted item's first block.
          // taskList(+1) > preceding task items > taskItem(+1) > block(+1)
          const precedingList = before.length ? replacement[0].nodeSize : 0;
          const precedingItems = tasksBefore.reduce((size, n) => size + n.nodeSize, 0);
          tr.setSelection(
            TextSelection.create(
              tr.doc,
              from + precedingList + 1 + precedingItems + 2 + markerFrom,
            ),
          );
        },
      }),
    ];
  },

  addStorage() {
    return {
      markdown: {
        // biome-ignore lint/suspicious/noExplicitAny: tiptap-markdown serializer types are not exported
        serialize(state: any, node: any) {
          state.renderList(node, "  ", () => "- ");
        },
        parse: {
          // biome-ignore lint/suspicious/noExplicitAny: markdown-it instance type not exported by tiptap-markdown
          setup(md: any) {
            if (!md.__taskListsAdded) {
              // Normalize escaped task list brackets \[ \] → [ ] before task list plugin runs.
              // Backward-compatibility shim, not an active workaround: TaskItemMarkdown
              // now writes "[ ] "/"[x] " unescaped, and `unescapeWikiLinks` deliberately
              // leaves single brackets alone. Notes serialized before task-list support
              // existed still carry `- \[ \]` on disk (tiptap-markdown escapes [ and ] in
              // plain text), and this is what still turns them back into task lists.
              // biome-ignore lint/suspicious/noExplicitAny: markdown-it core ruler state not exported
              md.core.ruler.before("block", "unescape-task-list", (state: any) => {
                state.src = state.src.replace(/^([-*+])\s+\\\[([xX ]?)\\\]/gm, "$1 [$2]");
              });
              md.use(taskListPlugin);
              md.__taskListsAdded = true;
            }
          },
          // updateDOM converts markdown-it-task-lists output classes to tiptap data-type attrs.
          // A markdown list can mix task and plain items (`- one` / `- [ ] two`):
          // it is split into runs, so the plain items stay a bullet list and the
          // task items a task list. Marking the whole list as a task list made
          // ProseMirror invent an empty task item on every reload.
          updateDOM(element: Element) {
            [...element.querySelectorAll(".contains-task-list")].forEach(splitMixedTaskList);
          },
        },
      },
    };
  },
});

/** Mark a task list, splitting a mixed one into task and plain runs. */
function splitMixedTaskList(list: Element): void {
  const items = [...list.children];
  const isTask = (li: Element) => li.classList.contains("task-list-item");
  if (list.tagName === "OL") {
    // Task items exist only in bullet lists (they serialize as `- [ ] `).
    // Keep an ordered list ordered, with its checkboxes as the literal text
    // they were typed as, rather than turning it into a bullet task list.
    list.classList.remove("contains-task-list");
    for (const li of items.filter(isTask)) {
      const input = li.querySelector("input.task-list-item-checkbox");
      const literal = input?.hasAttribute("checked") ? "[x]" : "[ ]";
      if (input) input.replaceWith(list.ownerDocument.createTextNode(literal));
      li.classList.remove("task-list-item");
    }
    return;
  }
  if (items.every(isTask)) {
    list.setAttribute("data-type", "taskList");
    return;
  }
  const doc = list.ownerDocument;
  const runs: Element[] = [];
  let current: Element | null = null;
  let currentIsTask = false;
  for (const li of items) {
    const task = isTask(li);
    if (!current || task !== currentIsTask) {
      current = doc.createElement("ul");
      if (task) {
        current.className = "contains-task-list";
        current.setAttribute("data-type", "taskList");
      }
      currentIsTask = task;
      runs.push(current);
    }
    current.appendChild(li);
  }
  list.replaceWith(...runs);
}

export const TaskItemMarkdown = TaskItem.extend({
  addStorage() {
    return {
      markdown: {
        // biome-ignore lint/suspicious/noExplicitAny: tiptap-markdown serializer types are not exported
        serialize(state: any, node: any) {
          state.write(node.attrs.checked ? "[x] " : "[ ] ");
          state.renderContent(node);
        },
        parse: {
          updateDOM(element: Element) {
            [...element.querySelectorAll(".task-list-item")].forEach((item) => {
              const input = item.querySelector("input");
              item.setAttribute("data-type", "taskItem");
              if (input) {
                item.setAttribute("data-checked", String((input as HTMLInputElement).checked));
                input.remove();
              }
            });
          },
        },
      },
    };
  },
});

// ---------------------------------------------------------------------------
// Underline and highlight (V-ISSUE-1, decision D8)
//
// Both round-trip through a deliberately narrow syntax: `<u>…</u>` and
// `==…==`. Note HTML stays off (`html: false`): the `<u>` rule matches only
// that exact tag pair, so `<script>`, `<b>` or `<u onclick=…>` remain literal
// text. Literal `<`/`>` typed in the editor are written as entities, and a
// literal `==x==` is written as `\==x==`, so neither turns into a mark on reload.
// ---------------------------------------------------------------------------

/**
 * A markdown-it inline rule for a fixed delimiter pair that wraps inline
 * content (which is parsed normally, so marks nest). `findClose` returns the
 * index of the closing delimiter, or -1.
 */
function delimitedInlineRule(
  open: string,
  close: string,
  tag: string,
  canOpen: (src: string, pos: number) => boolean,
  findClose: (src: string, from: number, max: number) => number,
) {
  // biome-ignore lint/suspicious/noExplicitAny: markdown-it inline state type not exported
  return (state: any, silent: boolean): boolean => {
    const start: number = state.pos;
    if (!state.src.startsWith(open, start) || !canOpen(state.src, start)) return false;
    const contentStart = start + open.length;
    const closeAt = findClose(state.src, contentStart, state.posMax);
    if (closeAt <= contentStart) return false;
    if (!silent) {
      const max = state.posMax;
      state.push(`${tag}_open`, tag, 1).markup = open;
      state.pos = contentStart;
      state.posMax = closeAt;
      state.md.inline.tokenize(state);
      state.posMax = max;
      state.push(`${tag}_close`, tag, -1).markup = close;
    }
    state.pos = closeAt + close.length;
    return true;
  };
}

/** `==x==`: no space just inside either delimiter, and no third `=` beside one. */
const highlightRule = delimitedInlineRule("==", "==", "mark", highlightCanOpen, highlightCloseAt);

/** `<u>x</u>`, exactly: no attributes, lowercase only. */
const underlineRule = delimitedInlineRule("<u>", "</u>", "u", () => true, underlineCloseAt);

/**
 * Escape a literal `==x==` in text so it reloads as text, not a highlight:
 * `\=` is a markdown escape for `=`, which breaks the opening delimiter.
 * Mirrors `highlightRule`'s opener and closer conditions.
 */
function escapeHighlightDelimiters(text: string): string {
  return text.replace(/(^|[^=])==(?=[^\s=])((?:(?!==)[\s\S])*?[^\s=])==(?!=)/g, "$1\\==$2==");
}

/** tiptap-markdown's own text escaping: `<`/`>` become entities. */
function escapeHtml(text: string): string {
  return text.replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

// biome-ignore lint/suspicious/noExplicitAny: prosemirror-markdown serializer specs are untyped here
type SerializerSpecs = Record<string, any>;
/** The parts of prosemirror-markdown's state used below; the rest is `@internal` in its typings. */
interface SerializerStateInternals {
  out: string;
  inTable: boolean;
  inlineContext: { text: string; start: boolean } | null;
  esc(str: string, startOfLine?: boolean): string;
  text(text: string, shouldEscape?: boolean): void;
  renderContent(parent: ProseMirrorNode): void;
}
type SerializerStateClass = new (
  nodes: SerializerSpecs,
  marks: SerializerSpecs,
  options: { hardBreakNodeName: string },
) => SerializerStateInternals;

/**
 * prosemirror-markdown's own serializer state, plus `inTable` (set by
 * tiptap-markdown's table serializer) and pipe escaping inside table cells.
 *
 * tiptap-markdown 0.9's state subclass is not used: it overrides `render` and
 * `markString` to move whitespace out of marks (`trimInline`) using offsets
 * into `state.out`, but prosemirror-markdown 1.14 buffers inline text before it
 * reaches `out`, so the offsets are stale and the trim cuts the wrong bytes
 * (`- **b**` saved as `- b**`). prosemirror-markdown 1.14 already expels
 * enclosing whitespace itself, so the base state is all that is needed.
 */
class VoltronSerializerState extends (MarkdownSerializerState as unknown as SerializerStateClass) {
  inTable = false;

  /**
   * In a table cell, every `|` is written as `\|`, in text and in code spans
   * alike: GFM splits cells on unescaped pipes before inline parsing, and
   * removes the backslash from `\|` even inside a code span.
   */
  override text(text: string, shouldEscape = true): void {
    const inline = this.inlineContext;
    if (!this.inTable || !inline) {
      super.text(text, shouldEscape);
      return;
    }
    const escaped = shouldEscape ? this.esc(text, inline.start && !inline.text) : text;
    super.text(escaped.replace(/\|/g, "\\|"), false);
  }
}

/**
 * tiptap-markdown's hard break calls `state.write("\\\n")`. Inside a
 * paragraph, prosemirror-markdown 1.14 is buffering the inline text at that
 * point, and `write` puts the previous block's closing blank line and the line
 * prefix (`> `, list indent) into that buffer after text already in it: the
 * paragraph's text lands on the block before it, and quote prefixes double on
 * every save. Inside inline content the break is added as buffered text
 * instead. The table branch (`<br>`) and the rule that drops a trailing break
 * are tiptap-markdown's own.
 */
function inlineHardBreak(original: SerializerSpecs[string]) {
  // biome-ignore lint/suspicious/noExplicitAny: tiptap-markdown serializer types are not exported
  return (state: any, node: ProseMirrorNode, parent: ProseMirrorNode, index: number) => {
    if (state.inTable || !state.inlineContext) {
      original?.(state, node, parent, index);
      return;
    }
    for (let i = index + 1; i < parent.childCount; i++) {
      if (parent.child(i).type !== node.type) {
        state.text("\\\n", false);
        return;
      }
    }
  };
}

/**
 * The image serializer (prosemirror-markdown's, written for inline images)
 * writes no block end. Images here are block nodes, so without one the next
 * block was written on the same line: `![a](x.png)### h` reloads as one
 * paragraph. An image directly in block content now closes its block.
 */
function blockImage(original: SerializerSpecs[string]) {
  // biome-ignore lint/suspicious/noExplicitAny: tiptap-markdown serializer types are not exported
  return (state: any, node: ProseMirrorNode, parent: ProseMirrorNode, index: number) => {
    original?.(state, node, parent, index);
    if (!parent.type.inlineContent) state.closeBlock(node);
  };
}

/**
 * Gives each editor a markdown serializer built on `VoltronSerializerState`,
 * replacing `storage.markdown.serializer.serialize` (used by `getMarkdown`
 * and by tiptap-markdown's clipboard copy). It runs in `onBeforeCreate` at a
 * lower priority than tiptap-markdown's Markdown extension (50), whose own
 * `onBeforeCreate` creates that storage, so it is in place before any
 * serialization, mounted or not. Nothing outside this editor is changed.
 */
const SerializerStateFix = Extension.create({
  name: "serializerStateFix",
  priority: 40,
  onBeforeCreate() {
    const serializer = (
      this.editor.storage as {
        markdown?: {
          serializer?: {
            nodes: SerializerSpecs;
            marks: SerializerSpecs;
            serialize: (content: ProseMirrorNode) => string;
          };
        };
      }
    ).markdown?.serializer;
    if (!serializer) return;
    serializer.serialize = (content) => {
      const nodes = serializer.nodes;
      nodes.hardBreak = inlineHardBreak(nodes.hardBreak);
      nodes.image = blockImage(nodes.image);
      const state = new VoltronSerializerState(nodes, serializer.marks, {
        hardBreakNodeName: "hardBreak",
      });
      state.renderContent(content);
      return state.out;
    };
  },
});

/**
 * `==` only delimits with no whitespace just inside it, so a highlight whose
 * text starts or ends with whitespace would not reload as one. (Highlight
 * cannot use the serializer's whitespace expelling: its flanking rules also
 * add spaces in text like `sig=abc==&t=xyz==`.) The edge character is written
 * as a numeric character reference instead, which decodes to the same text.
 */
// biome-ignore lint/suspicious/noExplicitAny: ProseMirror nodes from the serializer are untyped here
function highlightEdgeSpaces(text: string, node: any, parent: any, index: number): string {
  const highlighted = (n: { marks: ReadonlyArray<{ type: { name: string } }> } | null) =>
    !!n?.marks.some((m) => m.type.name === "highlight");
  if (!highlighted(node) || !text) return text;
  const prev = parent && index > 0 ? parent.child(index - 1) : null;
  const next = parent && index + 1 < parent.childCount ? parent.child(index + 1) : null;
  const ref = (ch: string) => `&#${ch.codePointAt(0)};`;
  let out = text;
  if (!highlighted(next) && /\s$/.test(out)) out = out.slice(0, -1) + ref(out.slice(-1));
  if (!highlighted(prev) && /^\s/.test(out)) out = ref(out[0]) + out.slice(1);
  return out;
}

/**
 * StarterKit with markdown specs for its underline mark and its text node.
 * Overriding the children keeps a single source of each extension (no
 * duplicate names, no extra packages).
 */
const MarkdownStarterKit = StarterKit.extend({
  addExtensions() {
    const children = (this.parent?.() ?? []) as AnyExtension[];
    return children.map((child): AnyExtension => {
      if (child.name === "underline") {
        return (child as Mark).extend({
          addStorage() {
            return {
              ...this.parent?.(),
              markdown: {
                serialize: {
                  open: "<u>",
                  close: "</u>",
                  mixable: true,
                  // Not expelled: prosemirror-markdown's flanking fix-up would
                  // add spaces around a mark in text like `a<u>b</u>c`.
                  expelEnclosingWhitespace: false,
                },
                parse: {
                  // biome-ignore lint/suspicious/noExplicitAny: markdown-it instance type not exported by tiptap-markdown
                  setup(md: any) {
                    if (md.__underlineAdded) return;
                    md.inline.ruler.before("emphasis", "underline_u", underlineRule);
                    md.__underlineAdded = true;
                  },
                },
              },
            };
          },
        });
      }
      if (child.name === "bulletList") {
        return (child as TiptapNode).extend({
          addStorage() {
            return {
              ...this.parent?.(),
              markdown: {
                // biome-ignore lint/suspicious/noExplicitAny: tiptap-markdown serializer types are not exported
                serialize(state: any, node: any, parent: any, index: number) {
                  // A bullet list next to a task list is written as part of one
                  // markdown list, separated by a blank line, which makes that
                  // whole list loose on reload. Write the bullets loose up front
                  // so the first save is already what a reload produces.
                  const isList = (n: { type: { name: string } } | null) =>
                    n?.type.name === "taskList" || n?.type.name === "bulletList";
                  const prev = parent && index > 0 ? parent.child(index - 1) : null;
                  const next =
                    parent && index + 1 < parent.childCount ? parent.child(index + 1) : null;
                  const list =
                    isList(prev) || isList(next)
                      ? node.type.create({ ...node.attrs, tight: false }, node.content)
                      : node;
                  state.renderList(list, "  ", () => "- ");
                },
              },
            };
          },
        });
      }
      if (child.name === "text") {
        return (child as TiptapNode).extend({
          addStorage() {
            return {
              markdown: {
                // biome-ignore lint/suspicious/noExplicitAny: tiptap-markdown serializer types are not exported
                serialize(state: any, node: any, parent: any, index: number) {
                  // An autolink's text is its URL: written as is, like
                  // prosemirror-markdown's own text serializer does.
                  if (state.inAutolink) {
                    state.text(node.text ?? "", false);
                    return;
                  }
                  // Escape as prosemirror-markdown's `text()` would (same
                  // start-of-line rule), then break up a literal `==x==`, then
                  // write it unescaped so the backslashes are not doubled.
                  // Text right after a hard break starts a source line too:
                  // unescaped, `# b` or `- b` there would reload as a new block.
                  const inline = state.inlineContext;
                  const afterBreak =
                    index > 0 && parent?.child(index - 1).type.name === "hardBreak";
                  const startOfLine = inline ? (inline.start && !inline.text) || afterBreak : false;
                  const escaped = state.esc(escapeHtml(node.text ?? ""), startOfLine);
                  state.text(
                    highlightEdgeSpaces(escapeHighlightDelimiters(escaped), node, parent, index),
                    false,
                  );
                },
              },
            };
          },
        });
      }
      return child;
    });
  },
});

/** Highlight, written and read as `==text==`. */
export const HighlightMarkdown = Highlight.extend({
  addStorage() {
    return {
      ...this.parent?.(),
      markdown: {
        // Not expelled: prosemirror-markdown's flanking fix-up would turn
        // `sig=abc==&t=xyz==` into `sig=abc ==&t=xyz==`.
        serialize: { open: "==", close: "==", mixable: true, expelEnclosingWhitespace: false },
        parse: {
          // biome-ignore lint/suspicious/noExplicitAny: markdown-it instance type not exported by tiptap-markdown
          setup(md: any) {
            if (md.__highlightAdded) return;
            md.inline.ruler.before("emphasis", "highlight_mark", highlightRule);
            md.__highlightAdded = true;
          },
        },
      },
    };
  },
});

/**
 * Undo the bracket escaping prosemirror-markdown applies to `[[Wiki Links]]`.
 *
 * `[[Wiki Links]]` are plain *text* in the document: an app's wiki-link
 * extension (Helm's WikiLink) contributes only decorations — no node, no mark —
 * and with no extension at all they are just text. Either way the serializer
 * sees ordinary characters and escapes them, as it should for generic text. Its
 * `esc()` (prosemirror-markdown/dist/index.js, ~line 820) escapes
 * `` ` * \ ~ [ ] _ ``, which turns `[[Some Note]]` into `\[\[Some Note\]\]` on
 * disk. The editor reads it back fine (re-parsing turns `\[` into `[`), but
 * every other reader of the file — other markdown editors, Claude Code, an MCP
 * server — sees the backslashes.
 *
 * Only the *doubled* pairs are unescaped, and that limit is load-bearing:
 * - `\[\[` / `\]\]` can only come from the text `[[` / `]]`, which is wiki-link
 *   syntax, so restoring them round-trips to the same document text.
 * - A single `\[` / `\]` protects literal prose. Unescaping `\[draft\]` or
 *   `\[text\](url)` would make them parse back as link syntax on the next load,
 *   silently rewriting the user's text. Leave them escaped.
 * - `\*`, `\~`, `` \` `` and `\\` are correct markdown for literal characters
 *   and are deliberately untouched.
 *
 * Code is skipped. prosemirror-markdown writes code-block and inline-code
 * content verbatim, so a `\[\[` inside a fence or a code span is real user
 * content (a regex, say) rather than an escape — rewriting it would corrupt it.
 *
 * @param markdown - Serializer output
 * @returns The same markdown with `\[\[`/`\]\]` restored outside code
 */
export function unescapeWikiLinks(markdown: string): string {
  // Non-global: `replace` with a global regex would be fine, but these run per
  // segment and a plain pattern keeps the intent obvious.
  const unescapeSegment = (segment: string) =>
    segment.replace(/\\\[\\\[/g, "[[").replace(/\\\]\\\]/g, "]]");

  // Open fence, if any: its marker, the blockquote depth it was opened at, and
  // the column (after the `>` markers) where its marker sits.
  let open: { fence: string; quotes: number; column: number } | null = null;
  return markdown
    .split("\n")
    .map((line) => {
      if (open) {
        // Inside a fence every line is code. Only a closing fence in the
        // opener's own container ends it: the same `>` depth, indented at
        // most 3 past the opener's column, and nothing but the marker. List
        // markers are not stripped here: `- ```` in code is code.
        const inside = stripQuotes(line, open.quotes);
        if (inside === null) {
          open = null; // the blockquote holding the fence ended
        } else {
          const closing = inside.match(/^( *)(`{3,}|~{3,})[ \t]*$/);
          if (
            closing &&
            closing[1].length <= open.column + 3 &&
            closing[2][0] === open.fence[0] &&
            closing[2].length >= open.fence.length
          ) {
            open = null;
          }
          return line;
        }
      }
      const { quotes, afterQuotes } = splitQuotes(line);
      const rest = afterQuotes.replace(/^[ \t]*(?:(?:[-*+]|\d{1,9}[.)])(?:[ \t]+|$))*[ \t]*/, "");
      const fence = rest.match(/^(`{3,}|~{3,})(.*)$/);
      // A backtick fence's info string cannot contain a backtick (CommonMark);
      // such a line is an inline code span, not a fence.
      if (fence && !(fence[1][0] === "`" && fence[2].includes("`"))) {
        open = { fence: fence[1], quotes, column: afterQuotes.length - rest.length };
        return line;
      }
      return unescapeOutsideCodeSpans(line, unescapeSegment);
    })
    .join("\n");
}

/** Count and strip a line's leading `>` markers. */
function splitQuotes(line: string): { quotes: number; afterQuotes: string } {
  let afterQuotes = line;
  let quotes = 0;
  for (;;) {
    const quote = afterQuotes.match(/^ {0,3}> ?/);
    if (!quote) break;
    quotes++;
    afterQuotes = afterQuotes.slice(quote[0].length);
  }
  return { quotes, afterQuotes };
}

/**
 * Strip exactly `depth` leading `>` markers, or return null when the line has
 * fewer (it is outside that blockquote). prosemirror-markdown writes a bare
 * `>` for a blank line inside a quote, so a quoted line is never lazy.
 */
function stripQuotes(line: string, depth: number): string | null {
  let rest = line;
  for (let i = 0; i < depth; i++) {
    const quote = rest.match(/^ {0,3}> ?/);
    if (!quote) return null;
    rest = rest.slice(quote[0].length);
  }
  return rest;
}

/**
 * Apply `transform` to the prose of one line, leaving code spans untouched.
 * Follows CommonMark: a run of n backticks opens a span that closes only at
 * the next run of exactly n backticks; an unmatched run is literal text, and
 * a backslash-escaped backtick never opens a span.
 */
function unescapeOutsideCodeSpans(line: string, transform: (prose: string) => string): string {
  let out = "";
  let proseStart = 0;
  let i = 0;
  while (i < line.length) {
    const ch = line[i];
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (ch !== "`") {
      i++;
      continue;
    }
    let runEnd = i;
    while (line[runEnd] === "`") runEnd++;
    const runLength = runEnd - i;
    // Find the next backtick run of exactly the same length.
    let j = runEnd;
    let close = -1;
    while (j < line.length) {
      if (line[j] !== "`") {
        j++;
        continue;
      }
      let k = j;
      while (line[k] === "`") k++;
      if (k - j === runLength) {
        close = k;
        break;
      }
      j = k;
    }
    if (close === -1) {
      i = runEnd; // unmatched: literal backticks, still prose
      continue;
    }
    out += transform(line.slice(proseStart, i)) + line.slice(i, close);
    proseStart = close;
    i = close;
  }
  return out + transform(line.slice(proseStart));
}

/**
 * Read the editor's content as the markdown that should land on disk.
 *
 * The single save-side entry point: every path that reads markdown out of the
 * rich editor goes through here, so the wiki-link unescape lives in exactly one
 * place. (Source mode is deliberately not a caller — its text never passes
 * through the serializer, so it has nothing to unescape.)
 *
 * @param editor - The TipTap editor to serialize
 * @returns Markdown for the document, or its plain text if tiptap-markdown is absent
 */
export function getEditorMarkdown(editor: Editor): string {
  const markdown =
    (editor.storage as { markdown?: { getMarkdown?: () => string } }).markdown?.getMarkdown?.() ??
    editor.getText();
  return unescapeWikiLinks(markdown);
}

/**
 * Link clicks never navigate the page. ⌘/Ctrl-click while editable, or any
 * click while read-only, asks the app to open the link (`onOpenLink`); the
 * app decides how (Helm and Forge: the Tauri opener). Interaction only: no
 * node, mark, or markdown spec.
 */
export const LinkClicks = Extension.create<{ onOpenLink: ((href: string) => void) | null }>({
  name: "linkClicks",
  addOptions() {
    return { onOpenLink: null };
  },
  addProseMirrorPlugins() {
    const options = this.options;
    return [
      new Plugin({
        key: new PluginKey("linkClicks"),
        props: {
          handleDOMEvents: {
            click(view, event) {
              const target = event.target;
              const element =
                target instanceof Element
                  ? target
                  : target instanceof Node
                    ? target.parentElement
                    : null;
              const anchor = element?.closest("a[href]");
              if (!anchor || !view.dom.contains(anchor)) return false;
              event.preventDefault();
              const href = anchor.getAttribute("href");
              if (href && (!view.editable || event.metaKey || event.ctrlKey)) {
                options.onOpenLink?.(href);
              }
              // Let ProseMirror place the caret as usual.
              return false;
            },
          },
        },
      }),
    ];
  },
});

/** Maps an image's markdown `src` to the URL the view loads. */
export type ImageResolver = (src: string) => string;

/**
 * Images whose displayed URL can differ from the `src` stored in markdown —
 * e.g. a relative `assets/x.png`, or a Tauri `convertFileSrc` URL. Only the
 * rendered `<img>` changes; the node's `src` attribute (what the serializer
 * writes) is left exactly as parsed.
 */
const ResolvedImage = Image.extend<ImageOptions & { resolveSrc: ImageResolver | null }>({
  addOptions() {
    return { ...(this.parent?.() as ImageOptions), resolveSrc: null };
  },
  renderHTML({ HTMLAttributes }) {
    const src = HTMLAttributes.src;
    const resolve = this.options.resolveSrc;
    return [
      "img",
      mergeAttributes(this.options.HTMLAttributes, {
        ...HTMLAttributes,
        src: resolve && typeof src === "string" && src ? resolve(src) : src,
      }),
    ];
  },
});

/**
 * Write a code block so its text survives a reload byte for byte:
 * - The fence is one backtick longer than the longest backtick run at the
 *   start of a code line (at least 3), so a ``` line in the code cannot close it.
 * - The code is always followed by a newline before the closing fence. The
 *   parser drops exactly one trailing newline, so code ending in blank lines
 *   keeps them (tiptap-markdown's `ensureNewLine` lost one per save).
 * An empty block stays "```\n```". Parsing is tiptap-markdown's own.
 */
const BLANK_CODE_ATTR = "data-vt-blank-code";

function withCodeBlockMarkdown(codeBlock: AnyExtension): AnyExtension {
  return (codeBlock as TiptapNode).extend({
    parseHTML() {
      return [
        {
          tag: `pre[${BLANK_CODE_ATTR}]`,
          preserveWhitespace: "full" as const,
          priority: 60,
          getContent: (dom, schema) =>
            Fragment.from(schema.text((dom as Element).getAttribute(BLANK_CODE_ATTR) ?? "\n")),
        },
        ...(this.parent?.() ?? []),
      ];
    },
    addStorage() {
      return {
        ...this.parent?.(),
        markdown: {
          parse: {
            // tiptap-markdown's own parse setup, plus: a code block holding only
            // whitespace keeps it. TipTap's HTML loader drops a text node that
            // is just "\n", so the text also rides along in an attribute that
            // this block's parse rule reads (see `parseHTML` above).
            // biome-ignore lint/suspicious/noExplicitAny: markdown-it instance type not exported by tiptap-markdown
            setup(this: { options: { languageClassPrefix?: string } }, md: any) {
              md.set({ langPrefix: this.options.languageClassPrefix ?? "language-" });
            },
            updateDOM(element: Element) {
              element.innerHTML = element.innerHTML.replace(/\n<\/code><\/pre>/g, "</code></pre>");
              for (const pre of element.querySelectorAll("pre")) {
                const text = pre.textContent ?? "";
                if (text && !/\S/.test(text)) pre.setAttribute(BLANK_CODE_ATTR, text);
                // A list item must start with a paragraph (schema), so a code
                // block first in an item would be moved out of the list. Give
                // it an empty first paragraph; `ParagraphMarkdown` writes that
                // paragraph as nothing, so the item saves as `- ```` again.
                const li = pre.parentElement;
                if (
                  li?.tagName === "LI" &&
                  li.firstElementChild === pre &&
                  !li.classList.contains("task-list-item")
                ) {
                  const before = pre.previousSibling;
                  if (!before || !/\S/.test(before.textContent ?? "")) {
                    pre.before(pre.ownerDocument.createElement("p"));
                  }
                }
              }
            },
          },
          // biome-ignore lint/suspicious/noExplicitAny: tiptap-markdown serializer types are not exported
          serialize(state: any, node: any) {
            const code: string = node.textContent;
            let longest = 0;
            for (const match of code.matchAll(/^[ \t]*(`+)/gm)) {
              longest = Math.max(longest, match[1].length);
            }
            const fence = "`".repeat(Math.max(3, longest + 1));
            state.write(`${fence}${node.attrs.language || ""}\n`);
            if (code) state.text(`${code}\n`, false);
            state.write(fence);
            state.closeBlock(node);
          },
        },
      };
    },
  });
}

export interface MarkdownExtensionOptions {
  /** Display-time image URL mapping (see `ResolvedImage`). */
  resolveImage?: ImageResolver | null;
}

/**
 * The extensions that determine the editor's *schema* and its markdown
 * parse/serialize behaviour — i.e. everything that decides what text a document
 * contains once markdown has been parsed.
 *
 * MarkdownEditor composes this with interaction-only extensions (Placeholder,
 * FindReplaceExtension, CodeBlockGapCursor, ClearMarksOnEnter,
 * HeadingKeyboardFix, MermaidSourceExtension, BlockCommands) and with an app's
 * own `extensions` (Helm: WikiLink, InlineTag). Those are deliberately excluded:
 * none of them registers a node, a mark, or a markdown spec, so none can change
 * the text of a parsed document. App extensions must keep to that too, or the
 * no-edit round trip stops being byte-identical.
 *
 * Tests build their editor from this same function. Re-declaring an
 * "equivalent" list in a test is how a harness silently becomes a different
 * editor from the one that ships — the task-list extensions below are exactly
 * that trap, because stock TaskList/TaskItem parse `- [ ] x` through
 * tiptap-markdown's built-in specs and produce different text than these do.
 *
 * `codeBlock` is passed in because the editor wraps it in a React node view and
 * tests do not; a node view cannot affect document text.
 */
export function markdownExtensions(
  codeBlock: AnyExtension,
  options: MarkdownExtensionOptions = {},
): AnyExtension[] {
  return [
    // Links never open on a plain click: the page must not navigate away (a
    // Tauri webview would leave the app). LinkClicks hands opening to the app.
    MarkdownStarterKit.configure({
      codeBlock: false,
      paragraph: false,
      link: { openOnClick: false },
    }),
    ParagraphMarkdown,
    HighlightMarkdown.configure({ multicolor: false }),
    withCodeBlockMarkdown(codeBlock),
    TaskListMarkdown,
    TaskItemMarkdown.configure({ nested: true }),
    ResolvedImage.configure({
      inline: false,
      allowBase64: false,
      resolveSrc: options.resolveImage ?? null,
    }),
    Table.configure({ resizable: false }),
    TableRow,
    TableHeader,
    TableCell,
    SerializerStateFix,
    Markdown.configure({
      html: false,
      transformPastedText: true,
      transformCopiedText: true,
    }),
  ];
}
