// The chat's folders: the primary folder (where the agent runs) and the added
// folders as chips, with Add folder… (the app's folder picker).
import { FolderIcon, PlusIcon, TimesIcon } from "./icons";
import { basename } from "./paths";
import type { Chat } from "./types";

export function ContextBar({
  chat,
  onAdd,
  onRemove,
}: {
  chat: Chat;
  onAdd: () => void;
  onRemove: (folder: string) => void;
}) {
  return (
    <fieldset
      aria-label="Chat folders"
      className="m-0 flex min-w-0 flex-wrap items-center gap-1.5 border-0 p-0 text-[11px]"
    >
      {chat.primaryFolder && (
        <span
          title={chat.primaryFolder}
          className="flex items-center gap-1 rounded-full border vt-border bg-base-200 px-2 py-0.5 font-medium"
        >
          <FolderIcon className="h-3.5 w-3.5" />
          {basename(chat.primaryFolder)}
        </span>
      )}
      {chat.folders.map((folder) => (
        <span
          key={folder}
          title={folder}
          className="flex items-center gap-1 rounded-full border vt-border px-2 py-0.5"
        >
          <FolderIcon className="h-3.5 w-3.5 opacity-60" />
          {basename(folder)}
          <button
            type="button"
            aria-label={`Remove ${folder}`}
            title={`Remove ${folder}`}
            className="-mr-1 flex h-4 w-4 items-center justify-center rounded-full opacity-60 hover:bg-base-300 hover:opacity-100"
            onClick={() => onRemove(folder)}
          >
            <TimesIcon className="h-3 w-3" />
          </button>
        </span>
      ))}
      <button
        type="button"
        className="flex items-center gap-0.5 rounded-full px-2 py-0.5 vt-muted hover:bg-base-200 hover:text-base-content"
        onClick={onAdd}
      >
        <PlusIcon className="h-3.5 w-3.5" />
        Add folder…
      </button>
    </fieldset>
  );
}
