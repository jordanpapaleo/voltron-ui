// What the Terminal tool needs from a shell engine. The Tauri adapter
// (`@jordanpapaleo/voltron-ui/terminal/tauri`) implements it with Voltron's
// Rust plugin; tests use a fake.

export interface OpenTerminal {
  /** Groups sessions (Forge: a workspace; other apps: the app). */
  scope: string;
  /** Working directory; the engine's default (home) when omitted. */
  cwd?: string;
  /** Run this instead of an interactive login shell. */
  command?: string;
}

/** A session's recent output, for replay when a view (re)attaches. */
export interface TerminalSnapshot {
  data: string;
  /**
   * Where `data` ends in the session's output, in UTF-8 bytes. With it, a
   * view writes only live output from here on, so nothing shows twice.
   */
  end?: number;
}

export interface TerminalBackend {
  open(options: OpenTerminal): Promise<{ id: string; title?: string }>;
  write(id: string, data: string): Promise<void>;
  resize(id: string, cols: number, rows: number): Promise<void>;
  close(id: string): Promise<void>;
  /**
   * Recent output, replayed when a view (re)attaches. Live output that
   * arrives from now on must reach `onOutput` listeners already subscribed.
   */
  buffer(id: string): Promise<TerminalSnapshot>;
  /** Whether a session is still known (false after an app restart). */
  exists(id: string, scope: string): Promise<boolean>;
  /** Live output; `start` is its offset in UTF-8 bytes (see `TerminalSnapshot.end`). */
  onOutput(id: string, listener: (data: string, start?: number) => void): () => void;
  onExit(listener: (id: string, code: number | null) => void): () => void;
}
