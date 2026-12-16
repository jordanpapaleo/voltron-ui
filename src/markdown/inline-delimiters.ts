/**
 * Where `==highlight==` and `<u>underline</u>` open and close. Shared by the
 * markdown-it rules in `extensions.ts` and the cursor mapper in
 * `cursor-position.ts`, so both agree on what is a mark and what is text.
 * Pure: no TipTap, no DOM.
 */

const isSpace = (ch: string | undefined) => ch === undefined || /\s/.test(ch);

/** `==` at `pos` can open: no `=` before it, and neither a space nor `=` after it. */
export function highlightCanOpen(src: string, pos: number): boolean {
  return (
    src.startsWith("==", pos) &&
    src[pos - 1] !== "=" &&
    !isSpace(src[pos + 2]) &&
    src[pos + 2] !== "="
  );
}

/**
 * Index of the `==` closing a highlight whose content starts at `from`, or -1.
 * The closer has no space or `=` before it and no `=` after it, and ends by `max`.
 */
export function highlightCloseAt(src: string, from: number, max: number): number {
  for (let i = src.indexOf("==", from); i !== -1 && i + 2 <= max; i = src.indexOf("==", i + 1)) {
    if (i > from && !isSpace(src[i - 1]) && src[i - 1] !== "=" && src[i + 2] !== "=") return i;
  }
  return -1;
}

/** Index of the `</u>` closing an underline whose content starts at `from`, or -1. */
export function underlineCloseAt(src: string, from: number, max: number): number {
  const i = src.indexOf("</u>", from);
  return i > from && i + 4 <= max ? i : -1;
}
