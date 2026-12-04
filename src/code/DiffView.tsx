// A file's diff: line numbers, added lines tinted with success, removed with error.
// Ported from Forge.
import { useEffect, useState } from "react";
import type { CodeBackend, ErrorReporter, FileDiff } from "./backend";
import { logError } from "./shared";

export interface DiffViewProps {
  backend: CodeBackend;
  folderId: string;
  path: string;
  onError?: ErrorReporter;
}

export function DiffView({ backend, folderId, path, onError = logError }: DiffViewProps) {
  const [diff, setDiff] = useState<FileDiff | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: once per file
  useEffect(() => {
    let live = true;
    setDiff(null);
    backend
      .gitFileDiff(folderId, path)
      .then((d) => live && setDiff(d))
      .catch((e) => onError("Couldn't load the diff", e));
    return () => {
      live = false;
    };
  }, [folderId, path]);
  if (!diff) return <div className="p-3 text-[12px] vt-muted">Loading diff…</div>;
  if (diff.binary) return <div className="p-3 text-[12px] vt-muted">Binary file</div>;
  return (
    <div className="overflow-x-auto bg-base-200/40 font-mono text-[11.5px] leading-[1.55]">
      {diff.hunks.map((h) => (
        <div key={h.header}>
          <div className="px-3 py-0.5 vt-muted">{h.header}</div>
          {h.lines.map((l, i) => (
            <div
              // biome-ignore lint/suspicious/noArrayIndexKey: diff lines are positional
              key={i}
              data-kind={l.kind}
              className={`flex whitespace-pre ${l.kind === "Add" ? "bg-success/15" : l.kind === "Del" ? "bg-error/15" : ""}`}
            >
              <span className="w-10 shrink-0 select-none pr-2 text-right vt-muted">
                {l.oldNo ?? ""}
              </span>
              <span className="w-10 shrink-0 select-none pr-2 text-right vt-muted">
                {l.newNo ?? ""}
              </span>
              <span className="w-3 shrink-0 select-none vt-muted">
                {l.kind === "Add" ? "+" : l.kind === "Del" ? "−" : " "}
              </span>
              <span>{l.text}</span>
            </div>
          ))}
        </div>
      ))}
      {diff.truncated && (
        <div className="p-3 vt-muted">
          Diff too large — open the file in VS Code to see the rest.
        </div>
      )}
    </div>
  );
}
