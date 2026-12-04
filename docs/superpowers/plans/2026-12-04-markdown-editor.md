# Shared Markdown Editor Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Helm's markdown editor becomes a library `MarkdownEditor`: TipTap rich editing plus a rendered/source toggle. Helm's main panel and side-panel notes use it, and Forge's Editor tool opens `.md` files in it.

**Design (approved by Jordan, 2026-12-04):**
- **Shared:**
  - The editing itself, ported from Helm's `src/components/editor/` editor core: TipTap with Helm's formatting, code blocks with coloring (`CodeBlockView`), Mermaid (`MermaidSource`/`MermaidPreview`), find and replace, block commands, editor keyboard fixes and markdown round-tripping.
  - The **rendered/source toggle**, the 📄 / {} pair. Source mode is plain markdown text editing; use the library's CodeMirror from the `code` entry if that's clean, otherwise a textarea.
- **Stays in Helm:** everything around the note.
  - The title row and its buttons, the status/pin/lock/tags row, the properties panel and frontmatter, and the Links To / Backlinks footer.
  - Note history, saving and git-sync coordination, wiki-link resolution by ULID, and inline tags.
  - Helm supplies these as extensions, slots and callbacks.
- **Used by:**
  - Helm's main-panel note view and its pinned (send to side) Note tabs. Both are identical by construction.
  - Forge's Editor tool for `.md`/`.markdown` files: rendered by default, with the toggle to source, keeping the Editor's ⌘S, unsaved dot, disk-change checks and CRLF handling.

## Global Constraints

- **Library:** a new entry `@jordanpapaleo/voltron-ui/markdown` (package export, build entry, core-deps test). TipTap and Mermaid deps belong to this entry only. No Tauri or Zustand, and content fills its container.
- **API (names may be refined, but they must be documented):**
  - The editor is `MarkdownEditor({ value, onChange, mode, onModeChange, extensions?, readOnly?, placeholder?, resolveImage?, onReady?, slots })`.
  - It edits markdown text in and out. The app owns loading, saving and frontmatter.
  - `MarkdownModeToggle` is the toggle control.
- **Helm parity:** Helm's CLAUDE.md applies, and every feature in FEATURE_MAP's editor areas must persist:
  - auto-save on blur and debounced, and pending-saves registration
  - cursor and scroll restore, and draft registration
  - wiki-link menu, inline tags, lock/read-only
  - find/replace, block commands, code blocks, Mermaid
  - print view, history modal
  - the shortcuts, and git-sync editor sync
  - image `convertFileSrc`
- **Repos and branches:** voltron-ui on `main`, and Helm and Forge on `voltron-ui-migration`. Implementers leave changes uncommitted. Leave Jordan's icon work and plan file untouched.
- **Gates:** each repo's tests, type check and lint are green. voltron-ui also runs the build. Forge also runs cargo if Rust changes.

## Review Focus

1. **Helm note round-trip:** opening and saving a note leaves its markdown byte-identical unless the user edited it. That covers frontmatter, wiki links, tags, code fences, Mermaid, tables and line endings.
2. **Rendered ↔ source switching:** switching never loses an edit or the cursor's approximate place.
3. **Helm editor behaviours keep working after the move:** auto-save timing, pending-save flush on close, and git-sync external-change handling.
4. **Forge `.md` files:** the save path and disk-change checks behave exactly as for code files.

---

### Task 1: Library `markdown` entry

- [ ] Port Helm's generic editor core into `src/markdown/`, with its tests: the extensions, CodeBlockView, Mermaid, find/replace, block commands, keyboard fixes and the markdown (de)serialiser Helm uses. Leave Helm-only pieces (wiki links, inline tags) as app extensions, but keep the extension hook generic enough for them.
- [ ] Add `MarkdownEditor` and `MarkdownModeToggle`, with tests: render, edit, `onChange` gives markdown, the toggle switches modes without losing text, read-only works, and a round-trip with no edit is byte-identical on a fixture set.
- [ ] Add the entry wiring and a demo use, and run the gates and the build.

### Task 2: Helm uses `MarkdownEditor`

- [ ] `NoteEditor` keeps Helm's note logic but renders the library `MarkdownEditor`, passing WikiLink and InlineTag as extensions plus Helm's slots and callbacks. The pinned Note tabs use the same component. The existing rendered/source toggle maps onto the library toggle.
- [ ] Delete the moved code. All Helm editor tests pass, moved or adapted. FEATURE_MAP gets each mapped editor feature verified ("persists — how").
- [ ] Run Helm's gates.

### Task 3: Forge Editor opens markdown in `MarkdownEditor`

- [ ] In the library's `code` Editor tool (`FileEditor`), `.md`/`.markdown` files render with `MarkdownEditor` and the mode toggle, defaulting to rendered. Every Editor behaviour is kept. Wire it so the `code` entry doesn't hard-depend on TipTap for non-markdown users, for example by lazy-importing the `markdown` entry.
- [ ] Add tests, and run the library and Forge gates.
