// Types shared by more than one entry. Dependency-neutral: no imports, so the
// core and code entries can use them without pulling in chat.

/** Reports a failure to the user (the app's toast); never swallow an error. */
export type ErrorReporter = (message: string, error?: unknown) => void;

/** The agent a chat or review runs on. */
export type Runtime = "claude-code" | "codex";

/** What a Chat tool tab keeps in its dock `data`. */
export interface ChatData {
  chatId?: string;
  title?: string;
}
