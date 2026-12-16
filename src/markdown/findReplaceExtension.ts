import { Extension } from "@tiptap/core";
import type { Node } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

export interface FindReplacePluginState {
  query: string;
  caseSensitive: boolean;
  wholeWord: boolean;
  matches: Array<{ from: number; to: number }>;
  activeMatchIndex: number;
  isOpen: boolean;
}

type FindReplaceAction =
  | { type: "OPEN" }
  | { type: "CLOSE" }
  | { type: "FIND"; query: string; caseSensitive: boolean; wholeWord: boolean }
  | { type: "NAVIGATE"; direction: 1 | -1 };

export const findReplacePluginKey = new PluginKey<FindReplacePluginState>("findReplace");

export function findMatchesInDocument(
  doc: Node,
  query: string,
  caseSensitive: boolean,
  wholeWord: boolean,
): Array<{ from: number; to: number }> {
  const matches: Array<{ from: number; to: number }> = [];
  if (!query) return matches;
  const q = caseSensitive ? query : query.toLowerCase();
  doc.descendants((node, pos) => {
    if (!node.isText) return true;
    const text = node.text ?? "";
    const haystack = caseSensitive ? text : text.toLowerCase();
    let start = 0;
    for (let idx = haystack.indexOf(q, start); idx !== -1; idx = haystack.indexOf(q, start)) {
      if (wholeWord) {
        const before = idx > 0 ? text[idx - 1] : "";
        const after = idx + query.length < text.length ? text[idx + query.length] : "";
        if (/\w/.test(before) || /\w/.test(after)) {
          start = idx + 1;
          continue;
        }
      }
      matches.push({ from: pos + idx, to: pos + idx + query.length });
      start = idx + query.length;
    }
    return true;
  });
  return matches;
}

/** Keep an active index inside `matches`: -1 when empty, else clamped to the last. */
function clampIndex(index: number, matches: readonly unknown[]): number {
  if (matches.length === 0) return -1;
  return Math.min(Math.max(index, 0), matches.length - 1);
}

/** Index of the match starting nearest to `pos` (-1 when there are none). */
export function nearestMatchIndex(matches: ReadonlyArray<{ from: number }>, pos: number): number {
  let best = -1;
  for (let i = 0; i < matches.length; i++) {
    if (best === -1 || Math.abs(matches[i].from - pos) < Math.abs(matches[best].from - pos)) {
      best = i;
    }
  }
  return best;
}

/**
 * The ranges that are still matches for the query in `doc`. Checked right
 * before replacing, so a replacement never lands on text that stopped
 * matching (under the current case and whole-word options).
 */
function currentMatches(
  doc: Node,
  ranges: ReadonlyArray<{ from: number; to: number }>,
  s: FindReplacePluginState,
): Array<{ from: number; to: number }> {
  const live = new Set(
    findMatchesInDocument(doc, s.query, s.caseSensitive, s.wholeWord).map(
      (m) => `${m.from}:${m.to}`,
    ),
  );
  return ranges.filter((m) => live.has(`${m.from}:${m.to}`));
}

/**
 * Scroll this editor's active match to the middle of the view. Scoped to the
 * editor's own DOM: two editors can be on screen (a main note and a pinned one).
 */
function scrollActiveMatchIntoView(root: HTMLElement): void {
  setTimeout(() => {
    root
      .querySelector(".vt-md-find-active")
      ?.scrollIntoView?.({ behavior: "smooth", block: "center" });
  }, 0);
}

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    findReplace: {
      openFind: () => ReturnType;
      closeFind: () => ReturnType;
      setFindQuery: (query: string, caseSensitive: boolean, wholeWord: boolean) => ReturnType;
      findNext: () => ReturnType;
      findPrevious: () => ReturnType;
      replaceCurrent: (replacement: string) => ReturnType;
      replaceAllMatches: (replacement: string) => ReturnType;
    };
  }
}

export const FindReplaceExtension = Extension.create({
  name: "findReplace",

  addProseMirrorPlugins() {
    return [
      new Plugin<FindReplacePluginState>({
        key: findReplacePluginKey,
        state: {
          init: (): FindReplacePluginState => ({
            query: "",
            caseSensitive: false,
            wholeWord: false,
            matches: [],
            activeMatchIndex: -1,
            isOpen: false,
          }),
          apply(tr, current) {
            // Any document change re-runs the search, so a match is never a
            // stale range that merely mapped through the edit.
            let prev = current;
            if (tr.docChanged && prev.query) {
              const active = prev.matches[prev.activeMatchIndex];
              const matches = findMatchesInDocument(
                tr.doc,
                prev.query,
                prev.caseSensitive,
                prev.wholeWord,
              );
              prev = {
                ...prev,
                matches,
                // Stay on the same occurrence: the live match nearest to where
                // the active one moved, not whatever now sits at its index.
                activeMatchIndex: active
                  ? nearestMatchIndex(matches, tr.mapping.map(active.from))
                  : clampIndex(prev.activeMatchIndex, matches),
              };
            }
            const action = tr.getMeta(findReplacePluginKey) as FindReplaceAction | undefined;
            if (!action) return prev;
            switch (action.type) {
              case "OPEN":
                return { ...prev, isOpen: true };
              case "CLOSE":
                return { ...prev, isOpen: false, query: "", matches: [], activeMatchIndex: -1 };
              case "FIND": {
                const { query, caseSensitive, wholeWord } = action;
                const matches = query
                  ? findMatchesInDocument(tr.doc, query, caseSensitive, wholeWord)
                  : [];
                return {
                  ...prev,
                  query,
                  caseSensitive,
                  wholeWord,
                  matches,
                  activeMatchIndex: matches.length > 0 ? 0 : -1,
                };
              }
              case "NAVIGATE": {
                if (prev.matches.length === 0) return prev;
                let idx = prev.activeMatchIndex + action.direction;
                if (idx < 0) idx = prev.matches.length - 1;
                if (idx >= prev.matches.length) idx = 0;
                return { ...prev, activeMatchIndex: idx };
              }
            }
          },
        },
        props: {
          decorations(state) {
            const s = findReplacePluginKey.getState(state);
            if (!s?.isOpen || !s.query || s.matches.length === 0) return DecorationSet.empty;
            const decos = s.matches.map((m, i) =>
              Decoration.inline(m.from, m.to, {
                class:
                  i === s.activeMatchIndex
                    ? "vt-md-find-match vt-md-find-active"
                    : "vt-md-find-match",
              }),
            );
            return DecorationSet.create(state.doc, decos);
          },
        },
      }),
    ];
  },

  addCommands() {
    return {
      openFind:
        () =>
        ({ tr, dispatch }) => {
          if (dispatch) {
            tr.setMeta(findReplacePluginKey, { type: "OPEN" } as FindReplaceAction);
            dispatch(tr);
          }
          return true;
        },

      closeFind:
        () =>
        ({ tr, dispatch }) => {
          if (dispatch) {
            tr.setMeta(findReplacePluginKey, { type: "CLOSE" } as FindReplaceAction);
            dispatch(tr);
          }
          return true;
        },

      setFindQuery:
        (query, caseSensitive, wholeWord) =>
        ({ tr, dispatch, state }) => {
          const s = findReplacePluginKey.getState(state);
          if (!s?.isOpen) return false;
          if (dispatch) {
            tr.setMeta(findReplacePluginKey, {
              type: "FIND",
              query,
              caseSensitive,
              wholeWord,
            } as FindReplaceAction);
            dispatch(tr);
          }
          return true;
        },

      findNext:
        () =>
        ({ editor, tr, dispatch, state }) => {
          const s = findReplacePluginKey.getState(state);
          if (!s?.isOpen || s.matches.length === 0) return false;
          if (dispatch) {
            tr.setMeta(findReplacePluginKey, {
              type: "NAVIGATE",
              direction: 1,
            } as FindReplaceAction);
            dispatch(tr);
            scrollActiveMatchIntoView(editor.view.dom);
          }
          return true;
        },

      findPrevious:
        () =>
        ({ editor, tr, dispatch, state }) => {
          const s = findReplacePluginKey.getState(state);
          if (!s?.isOpen || s.matches.length === 0) return false;
          if (dispatch) {
            tr.setMeta(findReplacePluginKey, {
              type: "NAVIGATE",
              direction: -1,
            } as FindReplaceAction);
            dispatch(tr);
            scrollActiveMatchIntoView(editor.view.dom);
          }
          return true;
        },

      replaceCurrent:
        (replacement) =>
        ({ editor, tr, state, dispatch }) => {
          // A read-only editor (a deleted or locked note) must not accept a
          // replacement. setEditable(false) blocks typing, not commands.
          if (!editor.isEditable) return false;
          const s = findReplacePluginKey.getState(state);
          if (!s || s.activeMatchIndex < 0) return false;
          const match = s.matches[s.activeMatchIndex];
          if (!match || currentMatches(state.doc, [match], s).length === 0) return false;
          if (dispatch) {
            tr.insertText(replacement, match.from, match.to);
            tr.setMeta(findReplacePluginKey, {
              type: "FIND",
              query: s.query,
              caseSensitive: s.caseSensitive,
              wholeWord: s.wholeWord,
            } as FindReplaceAction);
            dispatch(tr);
          }
          return true;
        },

      replaceAllMatches:
        (replacement) =>
        ({ editor, tr, state, dispatch }) => {
          if (!editor.isEditable) return false;
          const s = findReplacePluginKey.getState(state);
          if (!s || s.matches.length === 0) return false;
          const targets = currentMatches(state.doc, s.matches, s);
          if (targets.length === 0) return false;
          if (dispatch) {
            for (const { from, to } of [...targets].reverse()) {
              tr.insertText(replacement, from, to);
            }
            tr.setMeta(findReplacePluginKey, {
              type: "FIND",
              query: s.query,
              caseSensitive: s.caseSensitive,
              wholeWord: s.wholeWord,
            } as FindReplaceAction);
            dispatch(tr);
          }
          return true;
        },
    };
  },
});
