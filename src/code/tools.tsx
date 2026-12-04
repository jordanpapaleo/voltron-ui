// The Files, Changes and PR tools for a Dock. Each shows the current
// workspace (`scope`); with none it says to pick one. The view is keyed by the
// workspace, so switching never shows the previous workspace's data.
import type { ReactNode } from "react";
import { Dock } from "../dock/Dock";
import type { ToolDefinition } from "../tools/tool";
import type { CodeBackend, CodeScope, ErrorReporter } from "./backend";
import { ChangesView, type ChangesViewProps } from "./ChangesView";
import { FilesView, type FilesViewProps } from "./FilesView";
import { PrView, type PrViewProps } from "./PrView";

interface CodeToolOptions {
  backend: CodeBackend;
  /** The current workspace; null shows "Pick a workspace to use <label>." */
  scope: CodeScope | null;
  /** Something failed; show it to the user. Default console.error. */
  onError?: ErrorReporter;
  label?: string;
  /** Tool id (defaults: "files", "changes", "pr"). */
  id?: string;
}

export type FilesToolOptions = CodeToolOptions & Omit<FilesViewProps, "backend" | "scope">;

export type ChangesToolOptions = CodeToolOptions &
  Omit<ChangesViewProps, "backend" | "scope"> & {
    /** The tab's badge (Forge: "+N" changed files). */
    badge?: ReactNode;
  };

export type PrToolOptions = CodeToolOptions & Omit<PrViewProps, "backend" | "scope">;

function NoWorkspace({ label }: { label: string }) {
  return (
    <div className="flex flex-1 items-center justify-center p-6 text-sm vt-muted">
      Pick a workspace to use {label}.
    </div>
  );
}

function codeTool<O extends CodeToolOptions>(
  defaults: { id: string; label: string },
  options: O,
  view: (scope: CodeScope, options: O) => ReactNode,
  badge?: ReactNode,
): ToolDefinition {
  const { id = defaults.id, label = defaults.label, scope } = options;
  return {
    id,
    label,
    render: () => (
      <Dock.Tab title={label} badge={badge}>
        {scope ? view(scope, options) : <NoWorkspace label={label} />}
      </Dock.Tab>
    ),
  };
}

/** Files: every workspace folder as a tree, with a preview and change markers. */
export function filesTool(options: FilesToolOptions): ToolDefinition {
  return codeTool({ id: "files", label: "Files" }, options, (scope, { id, label, ...rest }) => (
    <FilesView key={scope.id} {...rest} scope={scope} />
  ));
}

/** Changes: uncommitted changes per folder, diffs, Commit & Push, review. */
export function changesTool(options: ChangesToolOptions): ToolDefinition {
  return codeTool(
    { id: "changes", label: "Changes" },
    options,
    (scope, { id, label, badge, ...rest }) => (
      <ChangesView key={scope.id} {...rest} scope={scope} />
    ),
    options.badge,
  );
}

/** PR: the pull request for each folder's branch, through the user's `gh`. */
export function prTool(options: PrToolOptions): ToolDefinition {
  return codeTool({ id: "pr", label: "PR" }, options, (scope, { id, label, ...rest }) => (
    <PrView key={scope.id} {...rest} scope={scope} />
  ));
}
