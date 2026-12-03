const TYPING_TAGS = new Set(["INPUT", "TEXTAREA", "SELECT"]);

/**
 * True when a keyboard event target is somewhere the user types: form fields
 * and contenteditable editors, including elements nested inside one. App
 * shortcut handlers skip these so ⌘← etc. keep their text-editing meaning.
 */
export function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el?.tagName) return false;
  return (
    el.isContentEditable ||
    TYPING_TAGS.has(el.tagName) ||
    !!el.closest('[contenteditable=""], [contenteditable="true"]')
  );
}
