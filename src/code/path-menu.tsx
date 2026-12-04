// The right-click menu for a workspace file or folder (Files' tree, the
// Editor's header): open in VS Code, reveal, and copy its paths.
import { ContextMenu } from "../chrome/ContextMenu";
import type { CodeBackend, CodeFolder, ErrorReporter } from "./backend";

export interface PathMenuAt {
  x: number;
  y: number;
  folder: CodeFolder;
  /** Relative to the folder, `/`-separated. */
  relPath: string;
}

export function PathMenu({
  at,
  backend,
  onError,
  onClose,
}: {
  at: PathMenuAt;
  backend: CodeBackend;
  onError: ErrorReporter;
  onClose: () => void;
}) {
  const absolute = `${at.folder.path}/${at.relPath}`;
  // navigator.clipboard works in Tauri's WebKit: a secure origin and a user gesture.
  const copy = (text: string) =>
    navigator.clipboard.writeText(text).catch((e) => onError("Couldn't copy the path", e));
  return (
    <ContextMenu
      x={at.x}
      y={at.y}
      onClose={onClose}
      items={[
        {
          kind: "action",
          label: "Open in VS Code",
          onClick: () =>
            backend
              .fileOpenInVscode(at.folder.id, at.relPath)
              .catch((e) => onError("Couldn't open VS Code", e)),
        },
        {
          kind: "action",
          label: "Reveal in Finder",
          onClick: () =>
            backend.revealItemInDir(absolute).catch((e) => onError("Couldn't reveal the file", e)),
        },
        { kind: "separator" },
        { kind: "action", label: "Copy path", onClick: () => copy(absolute) },
        { kind: "action", label: "Copy relative path", onClick: () => copy(at.relPath) },
      ]}
    />
  );
}
