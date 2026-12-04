# Back/Forward History Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Every app has back/forward navigation built from one library history component. Each app keeps its own separate history.

**Design (approved by Jordan, 2026-12-04):**
- "100% a history nav tool": Back and Forward step through the places you've been, like a browser. Each app defines its own places:
  - **Helm:** a view or a note.
  - **Forge:** a chat or workspace screen.
  - **Judgement:** a screen.
  - **Compass:** a nav page (Gateway, Notifications, Configuration, Routing).
- Going somewhere new pushes a step. Back and Forward move through the steps. Going somewhere new after going back drops the forward steps. Revisiting the current place does nothing.
- **Controls, the same in every app:**
  - ← and → buttons in the toolbar, disabled when there's nowhere to go.
  - ⌘[ / ⌘] and ⌘← / ⌘→, ignored while focus is in a text input, textarea or contenteditable.
  - Mouse back and forward buttons (`mouseup` with button 3/4).
- **Not in scope:** side-panel tab switches and dock rearranging aren't steps. History isn't persisted across restarts.

**Spec:** this document. The context is the Voltron UI principle that one shared implementation goes in the library and apps configure it.

## Global Constraints

- **Library:** no Zustand. Use a `useSyncExternalStore` store, as the library does today.
- **Apps:**
  - Keep each app's current navigation behaviour, including how a place is defined and any cap.
  - Replace each app's own history arrays and goBack/goForward logic with the library component.
- **Repos and branches:** voltron-ui on `main`, and the apps on `voltron-ui-migration`. Implementers leave changes uncommitted.
- **Gates per repo:** tests, the type check and lint are green. voltron-ui also runs `npm run build`. Compass lint was already red on untouched files.
- **Helm:** CLAUDE.md applies (FEATURE_MAP, `reportError`, bundled `uil:*` icons).

## Review Focus

1. Typing in an editor or input never triggers back/forward through ⌘← / ⌘→. Those keys move the cursor in text.
2. Going back to a place that was deleted (a note or chat removed since then) doesn't crash. The app skips the dead step or shows its empty state.
3. A redirect, such as opening a chat that loads asynchronously, doesn't push duplicate steps.

---

### Task 1: Library history component

**Files:** create `src/history/{history.ts,HistoryButtons.tsx,use-history-shortcuts.ts,index.ts}` with tests. Export from the core entry and document it in the README.

**API:**
- `createHistory<T>({ initial: T, same?: (a, b) => boolean, max?: number })`. It returns a store with these methods:
  - `getState()` returns `{ entries, index, current, canBack, canForward }`.
  - `subscribe`, `push(entry)`, `replace(entry)`, `back()`, `forward()`, `reset(entry)`.
- `useHistory(store)`, a hook.
- `<HistoryButtons history={store} />`: the ← → icon buttons, with labels "Back (⌘[)" and "Forward (⌘])". They're disabled at the ends.
- `useHistoryShortcuts(store, { enabled? })`: the key and mouse handlers, which skip editable targets.

- [ ] Tests first: push, back, forward, branch truncation, `same` dedupe, the `max` cap, `replace`; the buttons' disabled states; shortcuts ignored in inputs and contenteditable; mouse buttons 3/4.
- [ ] Implement and run the gates, including the build.

### Task 2: Apps adopt (parallel, one per app)

**Per app:**
- Back the app's existing navigation store with `createHistory`, keeping its place type and `navigate` call sites.
- Render `HistoryButtons` where the app's toolbar shows back/forward today. Compass adds them to its toolbar.
- Call `useHistoryShortcuts` once at the app root, and remove the app's own back/forward key handlers.
- Helm only: update FEATURE_MAP.

- [ ] Tests:
  - Navigating twice, then Back, returns to the first place, and Forward returns again.
  - ⌘← inside a text input doesn't navigate.
  - Going back to a deleted place doesn't crash.
- [ ] Run each app's gates.
