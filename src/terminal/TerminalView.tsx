// A live xterm attached to a session: replays its buffer, then streams
// output; keystrokes and size go back to the engine. Ported from Forge.
import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { useEffect, useRef } from "react";
import type { TerminalBackend } from "./backend";
import { onTerminalSettings } from "./settings";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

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
    // Subscribe before fetching the buffer; hold live output until it's
    // written. With offsets, write only live output past the snapshot's end,
    // so output that is in both shows once.
    let replayed = false;
    let end: number | undefined;
    const held: [string, number | undefined][] = [];
    const writeLive = (data: string, start: number | undefined) => {
      if (end === undefined || start === undefined || start >= end) {
        term.write(data);
        return;
      }
      const bytes = encoder.encode(data);
      if (start + bytes.length > end) term.write(decoder.decode(bytes.subarray(end - start)));
    };
    const unsubscribe = backend.onOutput(sessionId, (data, start) => {
      if (replayed) writeLive(data, start);
      else held.push([data, start]);
    });
    backend
      .buffer(sessionId)
      .then((snapshot) => {
        if (snapshot.data) term.write(snapshot.data);
        end = snapshot.end;
      })
      .catch(() => {})
      .finally(() => {
        replayed = true;
        for (const [data, start] of held) writeLive(data, start);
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
  // Padding goes on a wrapper: FitAddon sizes the grid to the host's full
  // height, so padding on the host itself would push the last line to the edge.
  return (
    <div className="h-full w-full px-2 pt-1 pb-3">
      <div ref={host} className="vt-terminal h-full w-full" />
    </div>
  );
}
