// A CodeMirror 6 editor for one file: syntax colours from the app's theme
// variables (light and dark follow the theme), line numbers, the shared mono
// font, and undo/redo. Uncontrolled: it starts from `initial`; key it by file
// to load another. A file with any CRLF reports its text with CRLF line ends
// (edited as LF lines, like VS Code applies a file's EOL on save).
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import {
  bracketMatching,
  HighlightStyle,
  indentOnInput,
  syntaxHighlighting,
} from "@codemirror/language";
import { Compartment, EditorState } from "@codemirror/state";
import {
  drawSelection,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
} from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import { useEffect, useRef } from "react";
import { languageFor, loadLanguage } from "./languages";

export interface CodeEditorProps {
  /** The file's text when it opens. */
  initial: string;
  /** Picks the language (by name or extension). */
  path: string;
  readOnly?: boolean;
  /** Every edit, with the whole text. */
  onChange?: (text: string) => void;
  /** Accessible name of the editing area. */
  label?: string;
}

const mix = (color: string, pct: number) =>
  `color-mix(in oklch, var(${color}) ${pct}%, transparent)`;

/** Chrome: the app's surfaces and text, so every theme (light or dark) applies. */
const theme = EditorView.theme({
  "&": {
    height: "100%",
    color: "var(--color-base-content)",
    backgroundColor: "var(--color-base-100)",
    fontSize: "calc(var(--vt-font-size, 13px) - 1px)",
  },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": {
    fontFamily: "var(--font-mono, var(--mono-font, ui-monospace, monospace))",
    lineHeight: "1.5",
  },
  ".cm-content": { caretColor: "var(--color-primary)" },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--color-primary)" },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, ::selection":
    { backgroundColor: mix("--color-primary", 25) },
  ".cm-activeLine": { backgroundColor: mix("--color-base-content", 4) },
  ".cm-gutters": {
    backgroundColor: "var(--color-base-100)",
    color: mix("--color-base-content", 40),
    border: "none",
  },
  ".cm-activeLineGutter": {
    backgroundColor: "transparent",
    color: "var(--color-base-content)",
  },
  ".cm-matchingBracket": { backgroundColor: mix("--color-primary", 20), outline: "none" },
});

/** Token colours from the theme's palette (DaisyUI semantic colours). */
const highlight = HighlightStyle.define([
  {
    tag: [t.keyword, t.operatorKeyword, t.modifier, t.controlKeyword],
    color: "var(--color-primary)",
  },
  { tag: [t.string, t.special(t.string), t.regexp], color: "var(--color-success)" },
  { tag: [t.number, t.bool, t.null, t.atom], color: "var(--color-warning)" },
  {
    tag: [t.comment, t.lineComment, t.blockComment],
    color: mix("--color-base-content", 50),
    fontStyle: "italic",
  },
  { tag: [t.function(t.variableName), t.function(t.propertyName)], color: "var(--color-info)" },
  { tag: [t.typeName, t.className, t.namespace], color: "var(--color-secondary)" },
  { tag: [t.tagName, t.heading], color: "var(--color-accent)", fontWeight: "600" },
  { tag: [t.attributeName, t.propertyName], color: "var(--color-info)" },
  { tag: [t.meta, t.processingInstruction], color: mix("--color-base-content", 60) },
  { tag: t.invalid, color: "var(--color-error)" },
  { tag: t.link, textDecoration: "underline" },
  { tag: t.emphasis, fontStyle: "italic" },
  { tag: t.strong, fontWeight: "700" },
]);

const editableExtensions = (readOnly: boolean) => [
  EditorState.readOnly.of(readOnly),
  EditorView.editable.of(!readOnly),
];

export function CodeEditor({ initial, path, readOnly = false, onChange, label }: CodeEditorProps) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const editable = useRef(new Compartment());
  const changed = useRef(onChange);
  changed.current = onChange;

  const crlf = initial.includes("\r\n");
  // Matches each line feed: "a\nb" becomes "a\r\nb"; text with no "\n" ("a b") is untouched.
  const withEol = (text: string) => (crlf ? text.replace(/\n/g, "\r\n") : text);

  // biome-ignore lint/correctness/useExhaustiveDependencies: one editor per mount (keyed by file)
  useEffect(() => {
    if (!host.current) return;
    const language = new Compartment();
    const v = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: initial,
        extensions: [
          lineNumbers(),
          highlightActiveLineGutter(),
          highlightActiveLine(),
          drawSelection(),
          history(),
          indentOnInput(),
          bracketMatching(),
          keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
          syntaxHighlighting(highlight),
          theme,
          language.of([]),
          editable.current.of(editableExtensions(readOnly)),
          EditorView.contentAttributes.of({ "aria-label": label ?? path }),
          EditorView.updateListener.of((u) => {
            // Lines are LF inside the editor (so pasted LF text splits into
            // lines); a CRLF file gets its CRLF back in the reported text.
            if (u.docChanged) changed.current?.(withEol(u.state.doc.toString()));
          }),
        ],
      }),
    });
    view.current = v;
    let live = true;
    const id = languageFor(path);
    if (id)
      loadLanguage(id)
        .then((ext) => live && v.dispatch({ effects: language.reconfigure(ext) }))
        .catch(() => {});
    return () => {
      live = false;
      v.destroy();
      view.current = null;
    };
  }, []);

  // Read-only can change while open (e.g. the folder was made read-only).
  useEffect(() => {
    view.current?.dispatch({ effects: editable.current.reconfigure(editableExtensions(readOnly)) });
  }, [readOnly]);

  return <div ref={host} data-vt-code-editor className="h-full min-h-0 w-full" />;
}
