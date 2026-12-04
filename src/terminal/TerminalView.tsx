// A live xterm attached to a session: replays its buffer, then streams
// output; keystrokes and size go back to the engine. Ported from Forge.
import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { useEffect, useRef } from "react";
import type { TerminalBackend } from "./backend";
import { onTerminalSettings } from "./settings";

function cssVar(name: string, fallback: string) {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

// The font from the page's CSS variables (Settings › Terminal sets them).
const fontFamily = () => cssVar("--font-mono", cssVar("--mono-font", "ui-monospace, monospace"));
const fontSize = () => Number.parseInt(cssVar("--terminal-font-size", "13"), 10) || 13;

export function TerminalView({
  backend,
  sessionId,
}: {
  backend: TerminalBackend;
  sessionId: string;
}) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const term = new Terminal({
      fontFamily: fontFamily(),
      fontSize: fontSize(),
      cursorBlink: true,
      theme: {
        background: cssVar("--color-base-100", "#1d232a"),
        foreground: cssVar("--color-base-content", "#e5e7eb"),
      },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    if (host.current) term.open(host.current);
    // Subscribe before fetching the buffer; hold live output until it's written.
    let replayed = false;
    const held: string[] = [];
    const unsubscribe = backend.onOutput(sessionId, (data) => {
      if (replayed) term.write(data);
      else held.push(data);
    });
    backend
      .buffer(sessionId)
      .then((buffer) => {
        if (buffer) term.write(buffer);
      })
      .catch(() => {})
      .finally(() => {
        replayed = true;
        for (const d of held) term.write(d);
      });
    const input = term.onData((data) => {
      backend.write(sessionId, data).catch(() => {});
    });
    const resize = () => {
      try {
        fit.fit();
        backend.resize(sessionId, term.cols, term.rows).catch(() => {});
      } catch {
        /* not laid out yet (e.g. a hidden tab) */
      }
    };
    const observer = new ResizeObserver(resize);
    if (host.current) observer.observe(host.current);
    resize();
    const offSettings = onTerminalSettings(() => {
      term.options.fontFamily = fontFamily();
      term.options.fontSize = fontSize();
      resize();
    });
    return () => {
      offSettings();
      observer.disconnect();
      input.dispose();
      unsubscribe();
      term.dispose();
    };
  }, [backend, sessionId]);
  return <div ref={host} className="vt-terminal h-full w-full px-2 py-1" />;
}
