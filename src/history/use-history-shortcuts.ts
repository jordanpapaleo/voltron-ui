import { useEffect } from "react";
import { isTyping } from "../lib/is-typing";
import type { HistoryStore } from "./history";

const BACK_KEYS = new Set(["[", "ArrowLeft"]);
const FORWARD_KEYS = new Set(["]", "ArrowRight"]);

/** Mouse side buttons, as reported by MouseEvent.button. */
const MOUSE_BACK = 3;
const MOUSE_FORWARD = 4;

/**
 * Back/forward from the keyboard (⌘[ ⌘] and ⌘← ⌘→) and the mouse's side
 * buttons. Keys are ignored while typing in an input, textarea, select or
 * contenteditable, where ⌘← / ⌘→ move the cursor, and during IME composition. Call once at the app root.
 */
export function useHistoryShortcuts(
  history: HistoryStore<unknown>,
  { enabled = true }: { enabled?: boolean } = {},
) {
  useEffect(() => {
    if (!enabled) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.isComposing || !e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      const back = BACK_KEYS.has(e.key);
      if (!back && !FORWARD_KEYS.has(e.key)) return;
      if (isTyping(e.target)) return;
      e.preventDefault();
      if (back) history.back();
      else history.forward();
    }
    function onMouseUp(e: MouseEvent) {
      if (e.button !== MOUSE_BACK && e.button !== MOUSE_FORWARD) return;
      e.preventDefault();
      if (e.button === MOUSE_BACK) history.back();
      else history.forward();
    }
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("mouseup", onMouseUp);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("mouseup", onMouseUp);
    };
  }, [history, enabled]);
}
