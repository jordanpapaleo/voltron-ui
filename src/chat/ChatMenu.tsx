// The chat's ⋮ menu: Rename, Skills & MCP servers, the app's own items
// (Forge: Usage & cost, Open in VS Code, Review…), Stop (while running) and
// Delete chat…. Ported from Forge.
import { useRef, useState } from "react";
import { ContextMenu, type ContextMenuItem } from "../chrome/ContextMenu";
import { InlineRename } from "../chrome/InlineRename";
import type { ChatBackend } from "./backend";
import { EllipsisVIcon, TimesIcon } from "./icons";
import { type ChatStore, useChat } from "./store";
import type { Chat } from "./types";

export interface ChatMenuProps {
  chatId: string;
  store: ChatStore;
  backend: ChatBackend;
  /** The app's items, shown after Skills & MCP servers. */
  menuItems?: (chat: Chat) => ContextMenuItem[];
  /** The chat was deleted (e.g. close its tab or go back to the list). */
  onDeleted?: (chatId: string) => void;
  onError?: (message: string, error?: unknown) => void;
}

export function ChatMenu({
  chatId,
  store,
  backend,
  menuItems,
  onDeleted,
  onError = () => {},
}: ChatMenuProps) {
  const ref = useRef<HTMLButtonElement>(null);
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [showSkills, setShowSkills] = useState(false);
  const state = useChat(store, chatId);
  const chat = state?.chat;
  const session = state?.session;
  const running = state?.turns.some((t) => t.status === "running") ?? false;
  if (!chat) return null;
  const fail = (what: string) => (e: unknown) => onError(what, e);

  const items: ContextMenuItem[] = [
    { kind: "action", label: "Rename", onClick: () => setRenaming(true) },
    { kind: "action", label: "Skills & MCP servers", onClick: () => setShowSkills(true) },
    ...(menuItems?.(chat) ?? []),
    ...(running
      ? [
          {
            kind: "action" as const,
            label: "Stop",
            onClick: () => {
              store.stop(chatId).catch(fail("Couldn't stop the agent"));
            },
          },
        ]
      : []),
    { kind: "separator" },
    {
      kind: "action",
      label: "Delete chat…",
      danger: true,
      onClick: async () => {
        try {
          const ok = await backend.confirm(`Delete “${chat.title}”? Its conversation is removed.`);
          if (!ok) return;
          await store.remove(chatId);
          onDeleted?.(chatId);
        } catch (e) {
          fail("Couldn't delete the chat")(e);
        }
      },
    },
  ];

  return (
    <div className="relative flex items-center gap-2">
      {renaming ? (
        <div className="w-64">
          <InlineRename
            label="Chat title"
            value={chat.title}
            onSave={(t) => {
              store.rename(chatId, t).catch(fail("Couldn't rename the chat"));
            }}
            onDone={() => setRenaming(false)}
          />
        </div>
      ) : null}
      <button
        ref={ref}
        type="button"
        aria-label="Chat menu"
        aria-haspopup="menu"
        className="vt-icon-button h-7 w-7"
        onClick={() => {
          const r = ref.current?.getBoundingClientRect();
          setAt({ x: (r?.right ?? 0) - 200, y: (r?.bottom ?? 0) + 4 });
        }}
      >
        <EllipsisVIcon />
      </button>
      {at && <ContextMenu x={at.x} y={at.y} onClose={() => setAt(null)} items={items} />}
      {showSkills && (
        <div
          role="dialog"
          aria-label="Skills & MCP servers"
          className="absolute right-0 top-9 z-40 max-h-96 w-72 overflow-y-auto rounded-lg border vt-border bg-base-200 p-3 text-[12px] shadow-xl"
        >
          <div className="mb-2 flex items-center justify-between">
            <span className="font-semibold">Skills & MCP servers</span>
            <button
              type="button"
              aria-label="Close"
              className="vt-icon-button h-6 w-6"
              onClick={() => setShowSkills(false)}
            >
              <TimesIcon />
            </button>
          </div>
          {!session ? (
            <p className="vt-muted">Send a message to start the session.</p>
          ) : (
            <>
              <p className="mb-1 font-medium">Skills ({session.skills.length})</p>
              <ul className="mb-3 list-disc pl-4">
                {session.skills.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ul>
              <p className="mb-1 font-medium">MCP servers ({session.mcpServers.length})</p>
              <ul className="list-disc pl-4">
                {session.mcpServers.map((m) => (
                  <li key={m.name}>
                    {m.name} · {m.status}
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </div>
  );
}
