// Find and Replace over a MarkdownEditor: decorations and commands from
// FindReplaceExtension in rendered mode, selections in the textarea in source
// mode. Rendered by MarkdownEditor when its `find` prop is open.
import type { Editor } from "@tiptap/core";
import { useEffect, useRef, useState } from "react";
import { findReplacePluginKey, nearestMatchIndex } from "./findReplaceExtension";
import { AngleDownIcon, AngleRightIcon, AngleUpIcon, TimesIcon } from "./icons";

/** Source mode's side of find/replace: its textarea and a way to replace its text. */
export interface SourceFindTarget {
  textarea: HTMLTextAreaElement | null;
  replaceContent: (newContent: string) => void;
  /**
   * Call `listener` after the text changes for any reason: typing, a load, a
   * replacement. Returns an unsubscribe function. Without it the bar falls
   * back to the textarea's `input` event, which misses programmatic loads.
   */
  subscribe?: (listener: () => void) => () => void;
}

interface FindReplaceBarProps {
  mode: "rendered" | "source";
  editor: Editor | null;
  textareaHandle: SourceFindTarget | null;
  expanded: boolean;
  /** When false, Replace stays hidden and replacement commands are not run. */
  allowReplace: boolean;
  onExpand: () => void;
  onClose: () => void;
}

export function findTextMatches(
  text: string,
  query: string,
  caseSensitive: boolean,
  wholeWord: boolean,
): Array<{ start: number; end: number }> {
  const results: Array<{ start: number; end: number }> = [];
  if (!query) return results;
  const q = caseSensitive ? query : query.toLowerCase();
  const haystack = caseSensitive ? text : text.toLowerCase();
  let pos = 0;
  for (let idx = haystack.indexOf(q, pos); idx !== -1; idx = haystack.indexOf(q, pos)) {
    if (wholeWord) {
      const before = idx > 0 ? text[idx - 1] : "";
      const after = idx + query.length < text.length ? text[idx + query.length] : "";
      if (/\w/.test(before) || /\w/.test(after)) {
        pos = idx + 1;
        continue;
      }
    }
    results.push({ start: idx, end: idx + query.length });
    pos = idx + query.length;
  }
  return results;
}

/**
 * Where `offset` in `before` sits in `after`: unchanged when the edit is past
 * it, shifted by the length change when the edit is before it.
 */
function shiftedOffset(before: string, after: string, offset: number): number {
  let prefix = 0;
  const max = Math.min(before.length, after.length);
  while (prefix < max && before[prefix] === after[prefix]) prefix++;
  return prefix >= offset ? offset : offset + (after.length - before.length);
}

/** Keep an active index inside a list of `count` matches: -1 when empty. */
function clampIndex(index: number, count: number): number {
  if (count === 0) return -1;
  return Math.min(Math.max(index, 0), count - 1);
}

export function FindReplaceBar({
  mode,
  editor,
  textareaHandle,
  expanded,
  allowReplace,
  onExpand,
  onClose,
}: FindReplaceBarProps) {
  const [findTerm, setFindTerm] = useState("");
  const [replaceTerm, setReplaceTerm] = useState("");
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);

  const [markdownMatches, setMarkdownMatches] = useState<Array<{ start: number; end: number }>>([]);
  const [markdownMatchIdx, setMarkdownMatchIdx] = useState(-1);
  /** The active source match's start and the text it was found in. */
  const activeRef = useRef<{ start: number; text: string } | null>(null);
  useEffect(() => {
    const m = markdownMatchIdx >= 0 ? markdownMatches[markdownMatchIdx] : undefined;
    const box = textareaHandle?.textarea;
    activeRef.current = m && box ? { start: m.start, text: box.value } : null;
  }, [markdownMatches, markdownMatchIdx, textareaHandle]);
  const [editorMatchState, setEditorMatchState] = useState({ matchCount: 0, currentMatch: 0 });

  const findInputRef = useRef<HTMLInputElement>(null);

  // Focus find input on mount
  useEffect(() => {
    findInputRef.current?.focus();
    findInputRef.current?.select();
  }, []);

  // Editor mode: open/close extension
  useEffect(() => {
    if (mode !== "rendered" || !editor) return;
    editor.commands.openFind();
    return () => {
      editor.commands.closeFind();
    };
  }, [mode, editor]);

  // Editor mode: sync query to extension on every change
  useEffect(() => {
    if (mode !== "rendered" || !editor) return;
    editor.commands.setFindQuery(findTerm, caseSensitive, wholeWord);
  }, [findTerm, caseSensitive, wholeWord, mode, editor]);

  // Editor mode: track match count from plugin state
  useEffect(() => {
    if (mode !== "rendered" || !editor) return;
    const update = () => {
      const s = findReplacePluginKey.getState(editor.state);
      setEditorMatchState({
        matchCount: s?.matches.length ?? 0,
        currentMatch: s?.matches.length ? s.activeMatchIndex + 1 : 0,
      });
    };
    editor.on("transaction", update);
    update();
    return () => {
      editor.off("transaction", update);
    };
  }, [mode, editor]);

  // Markdown mode: matches follow the text. Any change (typing, a load, a
  // replacement) re-runs the search and clamps the active index; the
  // selection is left alone so typing never loses the caret.
  useEffect(() => {
    if (mode !== "source" || !textareaHandle?.textarea) return;
    const box = textareaHandle.textarea;
    const refresh = () => {
      const matches = findTextMatches(box.value, findTerm, caseSensitive, wholeWord);
      // Stay on the same occurrence: the live match nearest the old active
      // one's start (an edit before it shifts it, and may add matches).
      const active = activeRef.current;
      setMarkdownMatches(matches);
      setMarkdownMatchIdx((idx) =>
        active
          ? nearestMatchIndex(
              matches.map((m) => ({ from: m.start })),
              shiftedOffset(active.text, box.value, active.start),
            )
          : clampIndex(idx, matches.length),
      );
    };
    if (textareaHandle.subscribe) return textareaHandle.subscribe(refresh);
    box.addEventListener("input", refresh);
    return () => box.removeEventListener("input", refresh);
  }, [findTerm, caseSensitive, wholeWord, mode, textareaHandle]);

  // Markdown mode: recompute matches on query / option change
  useEffect(() => {
    if (mode !== "source" || !textareaHandle?.textarea) return;
    const text = textareaHandle.textarea.value;
    const matches = findTextMatches(text, findTerm, caseSensitive, wholeWord);
    setMarkdownMatches(matches);
    setMarkdownMatchIdx(matches.length > 0 ? 0 : -1);
    if (matches.length > 0) {
      textareaHandle.textarea.setSelectionRange(matches[0].start, matches[0].end);
    }
  }, [findTerm, caseSensitive, wholeWord, mode, textareaHandle]);

  const matchCount = mode === "rendered" ? editorMatchState.matchCount : markdownMatches.length;
  const currentMatch =
    mode === "rendered"
      ? editorMatchState.currentMatch
      : markdownMatchIdx >= 0
        ? markdownMatchIdx + 1
        : 0;

  /** Matches in the textarea's text right now, never cached offsets. */
  const liveSourceMatches = () =>
    textareaHandle?.textarea
      ? findTextMatches(textareaHandle.textarea.value, findTerm, caseSensitive, wholeWord)
      : [];

  const handleFindNext = () => {
    if (mode === "rendered") {
      editor?.commands.findNext();
    } else {
      if (markdownMatches.length === 0) return;
      const next = (markdownMatchIdx + 1) % markdownMatches.length;
      setMarkdownMatchIdx(next);
      const m = markdownMatches[next];
      if (m && textareaHandle?.textarea) {
        textareaHandle.textarea.focus();
        textareaHandle.textarea.setSelectionRange(m.start, m.end);
      }
    }
  };

  const handleFindPrev = () => {
    if (mode === "rendered") {
      editor?.commands.findPrevious();
    } else {
      if (markdownMatches.length === 0) return;
      const prev = (markdownMatchIdx - 1 + markdownMatches.length) % markdownMatches.length;
      setMarkdownMatchIdx(prev);
      const m = markdownMatches[prev];
      if (m && textareaHandle?.textarea) {
        textareaHandle.textarea.focus();
        textareaHandle.textarea.setSelectionRange(m.start, m.end);
      }
    }
  };

  const handleReplaceCurrent = () => {
    if (!allowReplace) return;
    if (mode === "rendered") {
      editor?.commands.replaceCurrent(replaceTerm);
    } else {
      if (markdownMatchIdx < 0 || !textareaHandle?.textarea) return;
      // Re-read the text: the target is the active match in it now.
      const text = textareaHandle.textarea.value;
      const live = liveSourceMatches();
      const m = live[clampIndex(markdownMatchIdx, live.length)];
      if (!m) {
        setMarkdownMatches(live);
        setMarkdownMatchIdx(-1);
        return;
      }
      const newContent = text.slice(0, m.start) + replaceTerm + text.slice(m.end);
      textareaHandle.replaceContent(newContent);
      const newMatches = findTextMatches(newContent, findTerm, caseSensitive, wholeWord);
      setMarkdownMatches(newMatches);
      setMarkdownMatchIdx(newMatches.length > 0 ? 0 : -1);
    }
  };

  const handleReplaceAll = () => {
    if (!allowReplace) return;
    if (mode === "rendered") {
      editor?.commands.replaceAllMatches(replaceTerm);
    } else {
      if (!textareaHandle?.textarea) return;
      const text = textareaHandle.textarea.value;
      const live = liveSourceMatches();
      if (live.length === 0) return;
      let newContent = text;
      [...live].reverse().forEach((m) => {
        newContent = newContent.slice(0, m.start) + replaceTerm + newContent.slice(m.end);
      });
      textareaHandle.replaceContent(newContent);
      setMarkdownMatches([]);
      setMarkdownMatchIdx(-1);
    }
  };

  const handleFindKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      if (e.shiftKey) handleFindPrev();
      else handleFindNext();
    } else if (e.key === "Escape") {
      onClose();
    }
  };

  const toggleBtnClass = (active: boolean) =>
    `flex h-5 w-6 items-center justify-center rounded text-xs transition-colors ${
      active
        ? "bg-[var(--color-accent)] text-[var(--color-accent-content)]"
        : "text-[var(--color-muted)] hover:bg-[var(--color-border)]/60"
    }`;

  const iconBtnClass =
    "flex h-5 w-5 items-center justify-center rounded text-[var(--color-muted)] transition-colors hover:bg-[var(--color-border)]/60";

  const actionBtnClass =
    "flex h-5 items-center rounded px-1.5 text-xs text-[var(--color-muted)] transition-colors hover:bg-[var(--color-border)]/60";

  return (
    <div className="vt-md-find absolute right-4 top-2 z-50 w-[420px] max-w-[calc(100%-2rem)] overflow-hidden rounded-lg border border-[var(--color-border)] bg-[var(--color-base-200)] shadow-xl">
      {/* Find row */}
      <div className="flex items-center gap-1 px-1.5 py-1">
        {/* Replace is hidden, not disabled, while the text is read-only. */}
        {allowReplace ? (
          <button
            type="button"
            onClick={onExpand}
            className={iconBtnClass}
            aria-label={expanded ? "Collapse replace" : "Expand replace"}
            title={expanded ? "Collapse" : "Expand to replace"}
          >
            <AngleRightIcon
              className={`h-4 w-4 transition-transform ${expanded ? "rotate-90" : ""}`}
            />
          </button>
        ) : (
          <div className="h-5 w-5 shrink-0" />
        )}

        <input
          ref={findInputRef}
          type="text"
          value={findTerm}
          onChange={(e) => setFindTerm(e.target.value)}
          onKeyDown={handleFindKeyDown}
          placeholder="Find"
          className="min-w-0 flex-1 bg-transparent text-sm text-[var(--color-base-content)] outline-none placeholder:text-[var(--color-muted)]"
        />

        <button
          type="button"
          onClick={() => setCaseSensitive((v) => !v)}
          title="Match Case"
          className={toggleBtnClass(caseSensitive)}
        >
          Aa
        </button>
        <button
          type="button"
          onClick={() => setWholeWord((v) => !v)}
          title="Whole Word"
          className={`${toggleBtnClass(wholeWord)} underline`}
        >
          ab
        </button>

        {findTerm && (
          <span className="shrink-0 text-xs text-[var(--color-muted)]">
            {matchCount === 0 ? "No results" : `${currentMatch} of ${matchCount}`}
          </span>
        )}

        {/* Stepping is hidden, not disabled, while nothing matches. */}
        {matchCount > 0 && (
          <>
            <button
              type="button"
              onClick={handleFindPrev}
              title="Previous match"
              aria-label="Previous match"
              className={iconBtnClass}
            >
              <AngleUpIcon />
            </button>
            <button
              type="button"
              onClick={handleFindNext}
              title="Next match"
              aria-label="Next match"
              className={iconBtnClass}
            >
              <AngleDownIcon />
            </button>
          </>
        )}
        <button
          type="button"
          onClick={onClose}
          title="Close"
          aria-label="Close find"
          className={iconBtnClass}
        >
          <TimesIcon />
        </button>
      </div>

      {/* Replace row */}
      {expanded && allowReplace && (
        <div className="flex items-center gap-1 border-t border-[var(--color-border)] px-1.5 py-1">
          <div className="h-5 w-5 shrink-0" />
          <input
            type="text"
            value={replaceTerm}
            onChange={(e) => setReplaceTerm(e.target.value)}
            onKeyDown={(e) => e.key === "Escape" && onClose()}
            placeholder="Replace"
            className="min-w-0 flex-1 bg-transparent text-sm text-[var(--color-base-content)] outline-none placeholder:text-[var(--color-muted)]"
          />
          {matchCount > 0 && (
            <>
              <button type="button" onClick={handleReplaceCurrent} className={actionBtnClass}>
                Replace
              </button>
              <button type="button" onClick={handleReplaceAll} className={actionBtnClass}>
                Replace All
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
