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

export interface TerminalBackend {
  open(options: OpenTerminal): Promise<{ id: string; title?: string }>;
  write(id: string, data: string): Promise<void>;
  resize(id: string, cols: number, rows: number): Promise<void>;
  close(id: string): Promise<void>;
  /** Recent output, replayed when a view (re)attaches. */
  buffer(id: string): Promise<string>;
  /** Whether a session is still known (false after an app restart). */
  exists(id: string, scope: string): Promise<boolean>;
  onOutput(id: string, listener: (data: string) => void): () => void;
  onExit(listener: (id: string, code: number | null) => void): () => void;
}
