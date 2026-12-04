// The Usage tool: the current chat's context window, tokens and cost. With no
// chat it says to open one; the view is keyed by chat, so switching chats never
// shows the previous chat's usage.
import { Dock } from "../dock/Dock";
import type { ToolDefinition } from "../tools/tool";
import type { ChatBackend } from "./backend";
import type { ChatStore } from "./store";
import { UsageView, type UsageViewProps } from "./UsageView";

export interface UsageToolOptions {
  backend: ChatBackend;
  /** Shared by every view of the backend's chats (`createChatStore(backend)`). */
  store: ChatStore;
  /** The current chat; null shows "Open a chat to see its usage." */
  chatId: string | null;
  /** Something failed; show it to the user. Default console.error. */
  onError?: (message: string, error?: unknown) => void;
  /** Options for the `/compact` send; default the chat's own model, in agent mode. */
  sendOptions?: UsageViewProps["sendOptions"];
  label?: string;
  /** Tool id; default "usage". */
  id?: string;
}

export function usageTool({
  store,
  chatId,
  onError,
  sendOptions,
  label = "Usage",
  id = "usage",
}: UsageToolOptions): ToolDefinition {
  return {
    id,
    label,
    render: () => (
      <Dock.Tab title={label}>
        {chatId ? (
          <UsageView
            key={chatId}
            store={store}
            chatId={chatId}
            onError={onError}
            sendOptions={sendOptions}
          />
        ) : (
          <p className="p-4 text-[12px] vt-muted">Open a chat to see its usage.</p>
        )}
      </Dock.Tab>
    ),
  };
}
