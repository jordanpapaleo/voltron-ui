// A markdown editor with two surfaces over one text: rendered (TipTap rich
// text, Helm's editor core) and source (the raw markdown in a textarea). The
// app owns loading, saving and frontmatter; this edits a markdown body in and
// out.
//
// Text contract:
// - `onEdit` / `onChange` fire only for user edits. A load (mount, a new
//   `value`, `setMarkdown`), a selection, a mode switch or a read-only change
//   never calls them. `onEdit` carries no text: the body is serialized lazily,
//   when `getMarkdown()` asks (cached until the next edit). `onChange` hands the
//   whole body over on every edit, so it serializes per keystroke.
// - With no edit, `getMarkdown()` (and source mode's text) is `value` byte for
//   byte: the serializer only runs once the user has changed the document, and
//   an edit undone back to the loaded document reports the loaded bytes again.
// - A load is not undoable: ⌘Z after a reload never brings the old text back.
// - A body with CRLF line ends gets CRLF back in what the app is told.
// - `value` is for real reloads only. A `value` equal to the current text, or
//   to any text this editor reported since the last load (a late save echo),
//   is ignored. Anything else replaces the text. Prefer a stable `value` (read
//   once per document, `key` the editor per document) and `setMarkdown` for
//   explicit reloads.
import type { AnyExtension, Editor } from "@tiptap/core";
import Placeholder from "@tiptap/extension-placeholder";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { TextSelection } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { EditorContent, useEditor } from "@tiptap/react";
import {
  type ChangeEvent,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
  type RefObject,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { BlockCommands } from "./BlockCommands";
import { EDITABLE_CHANGED, richCodeBlock } from "./CodeBlockView";
import {
  docPositionToTextOffset,
  markdownIndexToTextOffset,
  resolveTextOffset,
  textOffsetToMarkdownIndex,
} from "./cursor-position";
import { ClearMarksOnEnter, HeadingKeyboardFix } from "./editor-keyboard";
import {
  bindMarkdownShortcuts,
  bindRichEditor,
  type EditorShortcutId,
  isFormattingShortcut,
  matchEditorShortcut,
  wrapMarkdownSelection,
} from "./editor-shortcuts";
import {
  CodeBlockGapCursor,
  getEditorMarkdown,
  handleTextPaste,
  type ImageResolver,
  LinkClicks,
  markdownExtensions,
} from "./extensions";
import { FindReplaceBar, type SourceFindTarget } from "./FindReplaceBar";
import { FindReplaceExtension } from "./findReplaceExtension";
import { type MarkdownMode, MarkdownModeToggle } from "./MarkdownModeToggle";
import { closeMermaidSource, MermaidSourceExtension } from "./MermaidSource";
import { applyScrollFraction, getScrollFraction } from "./scroll-fraction";

export type { MarkdownMode } from "./MarkdownModeToggle";

/** What `onPasteImage` resolves to: the `src` to insert (and its alt text), or nothing. */
export type PastedImage = string | { src: string; alt?: string } | null | undefined;

/** The find bar, when the app shows one (Helm: ⌘F opens it, a second ⌘F expands Replace). */
export interface MarkdownFindOptions {
  open: boolean;
  /** Show the Replace row. */
  expanded: boolean;
  /** False while the text may not change: Replace is hidden and refused. */
  allowReplace: boolean;
  onExpand: () => void;
  onClose: () => void;
}

/** Places an app can put its own UI. All optional. */
export interface MarkdownEditorSlots {
  /** A row above the text (outside the scroller). The built-in mode toggle ends it. */
  toolbar?: ReactNode;
  /** Above the text: inside the scroller in rendered mode, above the textarea in source mode. */
  before?: ReactNode;
  /** Below the text, placed like `before`. */
  after?: ReactNode;
  /** A row under the scroller (Helm: the Links To / Backlinks footer). */
  footer?: ReactNode;
  /** Inside the editor's positioned frame, after everything (Helm: the wiki-link menu). */
  overlay?: ReactNode;
}

export interface MarkdownEditorHandle {
  /** The surface showing now. */
  readonly mode: MarkdownMode;
  /** The TipTap editor while rendered (null in source mode). */
  readonly editor: Editor | null;
  /** The textarea while in source mode (null when rendered). */
  readonly textarea: HTMLTextAreaElement | null;
  /** The current body. Cheap: it is kept up to date on every edit. */
  getMarkdown: () => string;
  /** Replace the body without calling onChange (an external reload). */
  setMarkdown: (markdown: string) => void;
  focus: () => void;
  /** The caret as a surface-independent text offset (see cursor-position.ts). */
  getCursorTextOffset: () => number | null;
  /** Move the caret to a text offset and focus. Never throws. */
  setCursorTextOffset: (offset: number) => void;
  /** How far through the text the view is scrolled, 0…1, or null when it fits. */
  getScrollFraction: () => number | null;
  setScrollFraction: (fraction: number | null) => void;
}

export interface MarkdownEditorProps {
  /** The markdown body (no frontmatter). */
  value: string;
  /** Every user edit, with the whole body (serializes per keystroke; prefer `onEdit`). */
  onChange?: (markdown: string) => void;
  /** Every user edit, without the text. Read it with `handle.getMarkdown()` when needed. */
  onEdit?: () => void;
  /**
   * A link was asked to open: ⌘/Ctrl-click while editable, any click while
   * read-only. The editor never navigates the page itself.
   */
  onOpenLink?: (href: string) => void;
  /** Which surface shows. Default "rendered". */
  mode?: MarkdownMode;
  /** When given, the editor shows its own MarkdownModeToggle at the end of the toolbar row. */
  onModeChange?: (mode: MarkdownMode) => void;
  /**
   * App TipTap extensions (Helm: WikiLink, InlineTag). Read when the rendered
   * surface mounts. They must not add nodes, marks or markdown specs, or the
   * no-edit round trip stops being byte-identical.
   */
  extensions?: AnyExtension[];
  /** No edits on either surface; block commands, chords and Replace refuse. */
  readOnly?: boolean;
  /** Shown in an empty rendered document. */
  placeholder?: string;
  /** Maps an image's markdown `src` to the URL to load (display only). */
  resolveImage?: ImageResolver;
  /**
   * A pasted image in rendered mode. Save it and resolve to the `src` to
   * insert. Without it, an image paste falls through to the text paste.
   * Handle failures inside (a rejection inserts nothing).
   */
  onPasteImage?: (file: File) => Promise<PastedImage>;
  /** Called once, after mount, with the handle (also available through `ref`). */
  onReady?: (handle: MarkdownEditorHandle) => void;
  /** Focus left the text (Helm: save on blur). */
  onBlur?: () => void;
  find?: MarkdownFindOptions | null;
  /** Accessible name of the rendered surface. Source mode is "Markdown source". */
  label?: string;
  /** Classes on the root (it already fills its container). */
  className?: string;
  /** Classes on the text itself: the ProseMirror element and the textarea (Helm: "prose"). */
  contentClassName?: string;
  slots?: MarkdownEditorSlots;
  ref?: Ref<MarkdownEditorHandle>;
}

/** What a surface lends the editor while it is mounted. */
interface Surface {
  editor: Editor | null;
  textarea: HTMLTextAreaElement | null;
  load: (markdown: string) => void;
  focus: () => void;
  getCursorTextOffset: () => number | null;
  setCursorTextOffset: (offset: number) => void;
  getScrollFraction: () => number | null;
  setScrollFraction: (fraction: number | null) => void;
  replaceContent: (markdown: string) => void;
  /** Source only: call `listener` after each text change (typing, load, replace). */
  subscribeText?: (listener: () => void) => () => void;
}

/** The caret and reading position handed from the outgoing surface to the incoming one. */
interface Handoff {
  offset: number | null;
  fraction: number | null;
}

/** State shared by the editor and its surfaces, kept in refs (never stale in callbacks). */
interface Shared {
  /** The body as the app should see it now (stale while `pending` is set). */
  latest: RefObject<string>;
  /** Computes the body after an edit; run at most once, when someone asks. */
  pending: RefObject<(() => string) | null>;
  /** The current body, serializing a pending edit first. */
  resolve: () => string;
  /** A surface reports an edit whose text can be computed later. */
  edited: (compute: () => string) => void;
  /** Whether the body loaded last had CRLF line ends. */
  crlf: RefObject<boolean>;
  handoff: RefObject<Handoff | null>;
  /** The mode being rendered (set during render, so a cleanup sees a switch). */
  mode: RefObject<MarkdownMode>;
  readOnly: RefObject<boolean>;
  onBlur: RefObject<(() => void) | undefined>;
  onOpenLink: RefObject<((href: string) => void) | undefined>;
}

/** How many reported texts are remembered as possible save echoes. */
const ECHO_MEMORY = 64;

const toLf = (text: string) => text.replace(/\r\n/g, "\n");
const withEol = (text: string, crlf: boolean) => (crlf ? toLf(text).replace(/\n/g, "\r\n") : text);

export function MarkdownEditor({
  value,
  onChange,
  onEdit,
  onOpenLink,
  mode = "rendered",
  onModeChange,
  extensions,
  readOnly = false,
  placeholder,
  resolveImage,
  onPasteImage,
  onReady,
  onBlur,
  find,
  label = "Markdown editor",
  className = "",
  contentClassName = "",
  slots,
  ref,
}: MarkdownEditorProps) {
  const latest = useRef(value);
  const pending = useRef<(() => string) | null>(null);
  // Texts reported since the last load: a `value` equal to one is an echo.
  const emitted = useRef(new Set<string>());
  // The last text the app has seen (loaded or reported): onChange skips repeats.
  const reported = useRef(value);
  const crlf = useRef(value.includes("\r\n"));
  const handoff = useRef<Handoff | null>(null);
  const readOnlyRef = useRef(readOnly);
  readOnlyRef.current = readOnly;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onEditRef = useRef(onEdit);
  onEditRef.current = onEdit;
  const onOpenLinkRef = useRef(onOpenLink);
  onOpenLinkRef.current = onOpenLink;
  const onBlurRef = useRef(onBlur);
  onBlurRef.current = onBlur;
  const modeRef = useRef(mode);
  modeRef.current = mode;

  const surface = useRef<Surface | null>(null);
  // Re-render when a surface mounts, so the find bar sees its editor/textarea.
  const [, setSurfaceVersion] = useState(0);
  const attach = useCallback((next: Surface | null) => {
    surface.current = next;
    setSurfaceVersion((v) => v + 1);
  }, []);

  const resolve = useCallback(() => {
    const compute = pending.current;
    if (compute) {
      pending.current = null;
      latest.current = compute();
    }
    return latest.current;
  }, []);

  const edited = useCallback(
    (compute: () => string) => {
      pending.current = compute;
      onEditRef.current?.();
      const onChangeNow = onChangeRef.current;
      if (!onChangeNow) return;
      const markdown = resolve();
      if (markdown === reported.current) return;
      reported.current = markdown;
      emitted.current.add(markdown);
      if (emitted.current.size > ECHO_MEMORY) {
        const oldest = emitted.current.values().next().value;
        if (oldest !== undefined) emitted.current.delete(oldest);
      }
      onChangeNow(markdown);
    },
    [resolve],
  );

  const shared = useMemo<Shared>(
    () => ({
      latest,
      pending,
      resolve,
      edited,
      crlf,
      handoff,
      mode: modeRef,
      readOnly: readOnlyRef,
      onBlur: onBlurRef,
      onOpenLink: onOpenLinkRef,
    }),
    [resolve, edited],
  );

  const load = useCallback((markdown: string) => {
    pending.current = null;
    latest.current = markdown;
    reported.current = markdown;
    emitted.current.clear();
    crlf.current = markdown.includes("\r\n");
    surface.current?.load(markdown);
  }, []);

  // A new value from the app replaces the text, unless it is the text already
  // shown or one this editor reported (a save echo arriving late).
  useEffect(() => {
    if (value === resolve() || emitted.current.has(value)) return;
    load(value);
  }, [value, load, resolve]);

  const handle = useMemo<MarkdownEditorHandle>(
    () => ({
      get mode() {
        return modeRef.current;
      },
      get editor() {
        return surface.current?.editor ?? null;
      },
      get textarea() {
        return surface.current?.textarea ?? null;
      },
      getMarkdown: () => resolve(),
      setMarkdown: (markdown) => load(markdown),
      focus: () => surface.current?.focus(),
      getCursorTextOffset: () => surface.current?.getCursorTextOffset() ?? null,
      setCursorTextOffset: (offset) => surface.current?.setCursorTextOffset(offset),
      getScrollFraction: () => surface.current?.getScrollFraction() ?? null,
      setScrollFraction: (fraction) => surface.current?.setScrollFraction(fraction),
    }),
    [load, resolve],
  );
  useImperativeHandle(ref, () => handle, [handle]);

  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;
  useEffect(() => {
    onReadyRef.current?.(handle);
  }, [handle]);

  // Stable per textarea: the find bar re-runs its search when this changes.
  const sourceTextarea = mode === "source" ? (surface.current?.textarea ?? null) : null;
  const sourceTarget = useMemo<SourceFindTarget | null>(
    () =>
      sourceTextarea
        ? {
            textarea: sourceTextarea,
            replaceContent: (text) => surface.current?.replaceContent(text),
            subscribe: (listener) => surface.current?.subscribeText?.(listener) ?? (() => {}),
          }
        : null,
    [sourceTextarea],
  );

  return (
    <div
      className={`vt-md relative flex h-full min-h-0 w-full min-w-0 flex-col ${className}`.trim()}
      data-mode={mode}
    >
      {(slots?.toolbar || onModeChange) && (
        <div className="vt-md-toolbar flex shrink-0 items-center gap-2">
          <div className="min-w-0 flex-1">{slots?.toolbar}</div>
          {onModeChange && <MarkdownModeToggle mode={mode} onModeChange={onModeChange} />}
        </div>
      )}
      {mode === "rendered" ? (
        <RichSurface
          shared={shared}
          attach={attach}
          extensions={extensions}
          readOnly={readOnly}
          placeholder={placeholder}
          resolveImage={resolveImage}
          onPasteImage={onPasteImage}
          label={label}
          contentClassName={contentClassName}
          before={slots?.before}
          after={slots?.after}
        />
      ) : (
        <SourceSurface
          shared={shared}
          attach={attach}
          readOnly={readOnly}
          contentClassName={contentClassName}
          before={slots?.before}
          after={slots?.after}
        />
      )}
      {slots?.footer}
      {find?.open && (
        <FindReplaceBar
          key={mode}
          mode={mode}
          editor={mode === "rendered" ? (surface.current?.editor ?? null) : null}
          textareaHandle={sourceTarget}
          expanded={find.expanded}
          allowReplace={find.allowReplace && !readOnly}
          onExpand={find.onExpand}
          onClose={find.onClose}
        />
      )}
      {slots?.overlay}
    </div>
  );
}

/** Keep a document position inside `doc`, whatever the mapping produced. */
function clampPos(doc: ProseMirrorNode, pos: number): number {
  return Math.min(Math.max(pos, 0), doc.content.size);
}

/**
 * Before a surface unmounts for a mode switch, leave its caret and reading
 * position for the one replacing it. A layout cleanup runs while the DOM and
 * the TipTap editor are still alive. Any other unmount (the editor going away,
 * StrictMode's rehearsal) leaves nothing, so a mount never steals focus.
 */
function useHandoffOnUnmount(
  shared: Shared,
  surface: RefObject<Surface | null>,
  own: MarkdownMode,
) {
  useLayoutEffect(
    () => () => {
      const current = surface.current;
      if (!current || shared.mode.current === own) return;
      try {
        shared.handoff.current = {
          offset: current.getCursorTextOffset(),
          fraction: current.getScrollFraction(),
        };
      } catch {
        shared.handoff.current = null;
      }
    },
    [shared, surface, own],
  );
}

/**
 * Restore a handed-over caret and reading position, once, a frame after mount
 * (node views and layout settle first). The reading position goes first, then
 * the caret, which only scrolls when it is not already in view.
 */
function useRestoreHandoff(shared: Shared, surface: RefObject<Surface | null>, ready: boolean) {
  useEffect(() => {
    if (!ready) return;
    const pending = shared.handoff.current;
    if (!pending) return;
    const frame = requestAnimationFrame(() => {
      const current = surface.current;
      if (!current || shared.handoff.current !== pending) return;
      shared.handoff.current = null;
      current.setScrollFraction(pending.fraction);
      if (pending.offset !== null) current.setCursorTextOffset(pending.offset);
    });
    return () => cancelAnimationFrame(frame);
  }, [shared, surface, ready]);
}

function RichSurface({
  shared,
  attach,
  extensions: appExtensions,
  readOnly,
  placeholder,
  resolveImage,
  onPasteImage,
  label,
  contentClassName,
  before,
  after,
}: {
  shared: Shared;
  attach: (surface: Surface | null) => void;
  extensions?: AnyExtension[];
  readOnly: boolean;
  placeholder?: string;
  resolveImage?: ImageResolver;
  onPasteImage?: (file: File) => Promise<PastedImage>;
  label: string;
  contentClassName: string;
  before?: ReactNode;
  after?: ReactNode;
}) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  // Read through refs: extensions and editorProps are built once per mount.
  const placeholderRef = useRef(placeholder);
  placeholderRef.current = placeholder;
  const resolveImageRef = useRef(resolveImage);
  resolveImageRef.current = resolveImage;
  const onPasteImageRef = useRef(onPasteImage);
  onPasteImageRef.current = onPasteImage;

  // The document as loaded, and the text it was loaded from. While the
  // document equals it, the body is that text, byte for byte.
  const baseline = useRef<{ doc: ProseMirrorNode | null; text: string }>({
    doc: null,
    text: "",
  });
  // The text this surface opens with (an outgoing surface's edit is resolved now).
  const [initialText] = useState(() => shared.resolve());

  // biome-ignore lint/correctness/useExhaustiveDependencies: built once per mount; dynamic values are read through refs
  const extensions = useMemo(
    () => [
      ...markdownExtensions(richCodeBlock(), {
        resolveImage: (src) => resolveImageRef.current?.(src) ?? src,
      }),
      // Interaction only — none of these adds a node, mark, or markdown spec.
      Placeholder.configure({ placeholder: () => placeholderRef.current ?? "" }),
      ClearMarksOnEnter,
      HeadingKeyboardFix,
      CodeBlockGapCursor,
      MermaidSourceExtension,
      BlockCommands,
      LinkClicks.configure({ onOpenLink: (href: string) => shared.onOpenLink.current?.(href) }),
      ...(appExtensions ?? []),
      FindReplaceExtension,
    ],
    [],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: built once per mount; dynamic values are read through refs
  const editorProps = useMemo(
    () => ({
      attributes: {
        class: `vt-md-content vt-md-prose vt-text outline-none ${contentClassName}`.trim(),
        role: "textbox",
        "aria-multiline": "true",
        "aria-label": label,
      },
      handlePaste(view: EditorView, event: ClipboardEvent) {
        const paste = onPasteImageRef.current;
        const items = event.clipboardData?.items;
        if (paste && items && view.editable) {
          for (const item of Array.from(items)) {
            if (!item.type.startsWith("image/")) continue;
            const file = item.getAsFile();
            if (!file) continue;
            event.preventDefault();
            void paste(file).then(
              (result) => {
                const image = typeof result === "string" ? { src: result, alt: file.name } : result;
                if (!image?.src || view.isDestroyed) return;
                const node = view.state.schema.nodes.image.create({
                  src: image.src,
                  alt: image.alt ?? file.name,
                });
                view.dispatch(view.state.tr.replaceSelectionWith(node));
              },
              () => {},
            );
            return true;
          }
        }
        const text = event.clipboardData?.getData("text/plain");
        if (handleTextPaste(view, text)) {
          event.preventDefault();
          return true;
        }
        return false;
      },
    }),
    [],
  );

  const editor = useEditor({
    extensions,
    editorProps,
    content: toLf(initialText),
    editable: !readOnly,
  });

  // Set while the editor normalizes a freshly loaded document; not an edit.
  const normalizing = useRef(false);

  // The loaded document is the baseline for "unedited". Plugins that fix up a
  // document on its first transaction (StarterKit's trailing paragraph after a
  // final list, code block or table; table repair) run now, inside the load,
  // so a later click cannot turn them into an "edit" of an untouched note.
  useLayoutEffect(() => {
    if (!editor || editor.isDestroyed || baseline.current.doc) return;
    normalizing.current = true;
    try {
      editor.view.dispatch(editor.state.tr.setMeta("addToHistory", false));
      // A note that starts with diagrams has no text to rest the caret on until
      // the trailing paragraph exists, so the first pass opens a diagram's
      // source. Opening a note must show diagrams, not their source.
      editor.view.dispatch(closeMermaidSource(editor.state.tr).setMeta("addToHistory", false));
    } finally {
      normalizing.current = false;
    }
    baseline.current = { doc: editor.state.doc, text: initialText };
  }, [editor, initialText]);

  // User edits: the loaded document reports its loaded text; anything else is
  // serialized — lazily, when the body is asked for, from the newest document.
  useEffect(() => {
    if (!editor) return;
    const compute = () => {
      const { doc, text } = baseline.current;
      if (doc && editor.state.doc.eq(doc)) return text;
      // The serializer drops a final newline; a file that ended with one keeps it.
      let markdown = getEditorMarkdown(editor);
      if (/\n$/.test(text) && !markdown.endsWith("\n")) markdown += "\n";
      return withEol(markdown, shared.crlf.current);
    };
    const onUpdate = () => {
      if (normalizing.current) return;
      shared.edited(compute);
    };
    editor.on("update", onUpdate);
    return () => {
      editor.off("update", onUpdate);
    };
  }, [editor, shared]);

  // Serialize a pending edit while the editor is still alive (a mode switch
  // or unmount): afterwards there is no document to read.
  useLayoutEffect(() => () => void shared.resolve(), [shared]);

  useEffect(() => {
    if (!editor || editor.isDestroyed || editor.isEditable === !readOnly) return;
    // No `update` (that would read as an edit), but node views that hide
    // controls while read-only (CodeBlockView) listen for a transaction: send
    // a document-neutral one so they re-check.
    editor.setEditable(!readOnly, false);
    editor.view.dispatch(
      editor.state.tr.setMeta(EDITABLE_CHANGED, true).setMeta("addToHistory", false),
    );
  }, [editor, readOnly]);

  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    return bindRichEditor(editor);
  }, [editor]);

  // Placing the caret is a selection-only transaction, so it never reads as an
  // edit. Its scrollIntoView is ProseMirror's minimal scroll: nothing when the
  // caret is already visible.
  const placeCursor = useCallback(
    (offset: number) => {
      if (!editor || editor.isDestroyed) return;
      try {
        const { doc } = editor.state;
        const { pos, clamped } = resolveTextOffset(doc, offset);
        let target = pos;
        if (clamped) {
          // Outside the document: rather than jump to the far end, put the
          // caret at the top of what the restored view is showing.
          const box = scrollerRef.current?.getBoundingClientRect();
          const at = box && editor.view.posAtCoords({ left: box.left + 4, top: box.top + 4 });
          if (at) target = at.pos;
        }
        const selection = TextSelection.near(doc.resolve(clampPos(doc, target)));
        editor.view.dispatch(editor.state.tr.setSelection(selection).scrollIntoView());
      } catch {
        // Still leave a visible caret.
        editor.commands.scrollIntoView();
      }
      editor.commands.focus(null, { scrollIntoView: false });
    },
    [editor],
  );

  const surfaceRef = useRef<Surface | null>(null);
  useLayoutEffect(() => {
    if (!editor) return;
    const surface: Surface = {
      editor,
      textarea: null,
      load: (markdown) => {
        if (editor.isDestroyed) return;
        // emitUpdate false: a load is not an edit. addToHistory false: undo
        // must not bring back the text the load replaced.
        editor
          .chain()
          .setMeta("addToHistory", false)
          .setContent(toLf(markdown), { emitUpdate: false })
          .run();
        baseline.current = { doc: editor.state.doc, text: markdown };
      },
      // Keeps the current selection, like the textarea.
      focus: () => {
        editor.commands.focus();
      },
      getCursorTextOffset: () =>
        editor.isDestroyed
          ? null
          : docPositionToTextOffset(editor.state.doc, editor.state.selection.head),
      setCursorTextOffset: placeCursor,
      getScrollFraction: () =>
        scrollerRef.current ? getScrollFraction(scrollerRef.current) : null,
      setScrollFraction: (fraction) => {
        if (scrollerRef.current) applyScrollFraction(scrollerRef.current, fraction);
      },
      replaceContent: () => {},
    };
    surfaceRef.current = surface;
    attach(surface);
    // surfaceRef stays set: the handoff cleanup below still reads it on unmount.
    return () => attach(null);
  }, [editor, placeCursor, attach]);

  useHandoffOnUnmount(shared, surfaceRef, "rendered");
  useRestoreHandoff(shared, surfaceRef, !!editor);

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: onBlur bubbles from TipTap's focusable editor content
    <div
      ref={scrollerRef}
      className="vt-md-scroll relative min-h-0 flex-1 overflow-y-auto"
      onBlur={(event) => {
        // Focus moving within the editor (the code-block language field, a
        // slot input) is not leaving it.
        const next = event.relatedTarget;
        if (next instanceof Node && event.currentTarget.contains(next)) return;
        shared.onBlur.current?.();
      }}
    >
      {before}
      <EditorContent editor={editor} />
      {after}
    </div>
  );
}

function SourceSurface({
  shared,
  attach,
  readOnly,
  contentClassName,
  before,
  after,
}: {
  shared: Shared;
  attach: (surface: Surface | null) => void;
  readOnly: boolean;
  contentClassName: string;
  before?: ReactNode;
  after?: ReactNode;
}) {
  // The textarea's text is always LF (browsers normalize it); CRLF is put back
  // in what the app is told.
  const [initialText] = useState(() => shared.resolve());
  const [text, setText] = useState(() => toLf(initialText));
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const textRef = useRef(text);
  textRef.current = text;
  // The text as loaded: while the box holds it, the body is that, byte for byte.
  const baseline = useRef({ lf: text, raw: initialText });
  // Caret to reapply once a reload has repainted the box (a new value drops it to the end).
  const pendingCaret = useRef<number | null>(null);
  // Find/Replace listens here so its matches follow every text change.
  const textListeners = useRef(new Set<() => void>());
  // biome-ignore lint/correctness/useExhaustiveDependencies: `text` is the trigger — listeners run once the box holds the new text
  useEffect(() => {
    for (const listener of textListeners.current) listener();
  }, [text]);

  const report = useCallback(
    (next: string) => {
      setText(next);
      shared.edited(() =>
        next === baseline.current.lf ? baseline.current.raw : withEol(next, shared.crlf.current),
      );
    },
    [shared],
  );

  const applyFormatting = (id: EditorShortcutId) => {
    if (!isFormattingShortcut(id) || shared.readOnly.current) return;
    const box = textareaRef.current;
    if (!box) return;
    const wrapped = wrapMarkdownSelection(box.value, box.selectionStart, box.selectionEnd, id);
    if (!wrapped) return;
    report(wrapped.value);
    requestAnimationFrame(() => {
      const current = textareaRef.current;
      if (!current) return;
      current.selectionStart = wrapped.start;
      current.selectionEnd = wrapped.end;
    });
  };
  const applyFormattingRef = useRef(applyFormatting);
  applyFormattingRef.current = applyFormatting;

  useEffect(() => {
    const element = textareaRef.current;
    if (!element) return;
    return bindMarkdownShortcuts(element, (id) => applyFormattingRef.current(id));
  }, []);

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    const id = matchEditorShortcut(e.nativeEvent);
    if (!id || !isFormattingShortcut(id)) return;
    // An app-installed window listener applies the chord first and marks it
    // handled. Applying it again here would wrap the selection twice.
    if (e.nativeEvent.defaultPrevented) return;
    e.preventDefault();
    applyFormatting(id);
  };

  const handleChange = (e: ChangeEvent<HTMLTextAreaElement>) => {
    if (shared.readOnly.current) return;
    report(e.target.value);
  };

  // Runs before paint so the caret never visibly jumps after a reload.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `text` is the trigger — the caret is reapplied on the render that paints the reloaded text
  useLayoutEffect(() => {
    const caret = pendingCaret.current;
    if (caret === null) return;
    pendingCaret.current = null;
    textareaRef.current?.setSelectionRange(caret, caret);
  }, [text]);

  // Set the selection before focusing: focusing reveals the cached selection
  // with a minimal scroll, which keeps the caret on screen.
  const setCursorTextOffset = useCallback((offset: number) => {
    const box = textareaRef.current;
    if (!box) return;
    const index = textOffsetToMarkdownIndex(textRef.current, offset);
    box.setSelectionRange(index, index);
    box.focus();
  }, []);

  const surfaceRef = useRef<Surface | null>(null);
  useLayoutEffect(() => {
    const surface: Surface = {
      editor: null,
      textarea: textareaRef.current,
      load: (markdown) => {
        const lf = toLf(markdown);
        baseline.current = { lf, raw: markdown };
        // Best effort on the caret: hold its index, clamped to the new text.
        pendingCaret.current = Math.min(textareaRef.current?.selectionStart ?? 0, lf.length);
        setText(lf);
      },
      focus: () => textareaRef.current?.focus(),
      getCursorTextOffset: () => {
        const box = textareaRef.current;
        return box ? markdownIndexToTextOffset(textRef.current, box.selectionStart) : null;
      },
      setCursorTextOffset,
      getScrollFraction: () =>
        textareaRef.current ? getScrollFraction(textareaRef.current) : null,
      setScrollFraction: (fraction) => {
        if (textareaRef.current) applyScrollFraction(textareaRef.current, fraction);
      },
      replaceContent: (next) => {
        if (!shared.readOnly.current) report(toLf(next));
      },
      subscribeText: (listener) => {
        textListeners.current.add(listener);
        return () => {
          textListeners.current.delete(listener);
        };
      },
    };
    surfaceRef.current = surface;
    attach(surface);
    // surfaceRef stays set: the handoff cleanup below still reads it on unmount.
    return () => attach(null);
  }, [attach, report, setCursorTextOffset, shared]);

  useHandoffOnUnmount(shared, surfaceRef, "source");
  useRestoreHandoff(shared, surfaceRef, true);

  return (
    <div className="vt-md-scroll relative flex min-h-0 flex-1 flex-col">
      {before}
      <textarea
        ref={textareaRef}
        value={text}
        onChange={handleChange}
        onKeyDown={handleKeyDown}
        onBlur={() => shared.onBlur.current?.()}
        readOnly={readOnly}
        spellCheck={false}
        aria-label="Markdown source"
        className={`vt-md-content vt-md-source vt-text min-h-0 flex-1 resize-none bg-transparent outline-none ${contentClassName}`.trim()}
      />
      {after}
    </div>
  );
}
