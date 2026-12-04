// To do: what AI needs from the user in this workspace — tasks only they can
// do or decide, and code review findings. Agents add and close items through
// the app's own tool server; here the user resolves, dismisses, discusses or
// fixes them. Ported from Forge's To do tab.
import { useEffect, useState } from "react";
import type { CodeScope, ErrorReporter, Todo, TodoBackend, TodoStatus } from "./backend";
import { logError } from "./shared";
import { useScopedLoad } from "./use-scoped-load";

/** How an item is sent to the agent: Discuss asks, Fix lets it edit. */
export type TodoSendMode = "ask" | "agent";

export interface TodoViewProps {
  backend: TodoBackend;
  scope: CodeScope;
  /** The chat in view: where Discuss and Fix send. Null says to open one. */
  chatId?: string | null;
  /** Changing it reloads the list (e.g. an agent changed it). */
  refreshKey?: unknown;
  onError?: ErrorReporter;
  /** An item was added or its status changed (refresh the app's other views, e.g. a count). */
  onChanged?: () => void;
  /** Sends text to a chat's agent; Discuss and Fix show only when given. */
  sendToAgent?: (chatId: string, text: string, mode: TodoSendMode) => Promise<void>;
  /** The chat that raised an item, for "from <chat>". */
  chatForTodo?: (todo: Todo) => { id: string; title: string } | undefined;
  onOpenChat?: (chatId: string) => void;
  /** The agent tool server whose `resolve_todo` closes items (Forge: "forge"); Fix names it. */
  toolServer?: string;
}

const where = (t: Todo) => (t.file ? (t.line ? `${t.file}:${t.line}` : t.file) : null);

function describe(t: Todo) {
  return [`**${t.title}** (To do item ${t.id})`, where(t) ? `At ${where(t)}.` : "", t.detail]
    .filter(Boolean)
    .join("\n\n");
}

interface ItemActions {
  backend: TodoBackend;
  onError: ErrorReporter;
  onChange: () => void;
  send?: (text: string, mode: TodoSendMode) => void;
  chatForTodo?: TodoViewProps["chatForTodo"];
  onOpenChat?: (chatId: string) => void;
  toolServer?: string;
}

function Item({ todo, ...actions }: { todo: Todo } & ItemActions) {
  const { backend, onError, onChange, send, chatForTodo, onOpenChat, toolServer } = actions;
  const [open, setOpen] = useState(false);
  const source = chatForTodo?.(todo);
  const closed = todo.status !== "open";

  async function setStatus(status: TodoStatus) {
    try {
      await backend.todoSetStatus(todo.id, status, null);
      onChange();
    } catch (e) {
      onError("Couldn't update the item", e);
    }
  }

  return (
    <li aria-label={todo.title} className="flex flex-col gap-1 px-3 py-2">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className={`text-left text-[13px] font-medium ${closed ? "vt-muted line-through" : ""}`}
      >
        {todo.title}
      </button>
      <div className="flex flex-wrap items-center gap-2 text-[11px] vt-muted">
        {where(todo) && <code>{where(todo)}</code>}
        {todo.severity && (
          <span
            className={`rounded px-1 ${todo.severity === "important" ? "bg-warning/20 text-warning" : "bg-base-200"}`}
          >
            {todo.severity}
          </span>
        )}
        {source && (
          <button
            type="button"
            aria-label={`From ${source.title}`}
            className="hover:underline"
            onClick={() => onOpenChat?.(source.id)}
          >
            from {source.title}
          </button>
        )}
        {closed && (
          <span>
            {todo.status === "resolved" ? "Resolved" : "Dismissed"}
            {todo.note ? ` · ${todo.note}` : ""}
          </span>
        )}
      </div>
      {open && todo.detail && <p className="whitespace-pre-wrap text-[12px]">{todo.detail}</p>}
      <div className="flex flex-wrap gap-1">
        {closed ? (
          <button type="button" className="btn btn-xs" onClick={() => setStatus("open")}>
            Reopen
          </button>
        ) : (
          <>
            <button type="button" className="btn btn-xs" onClick={() => setStatus("resolved")}>
              Resolve
            </button>
            <button
              type="button"
              className="btn btn-xs btn-ghost"
              onClick={() => setStatus("dismissed")}
            >
              Dismiss
            </button>
            {send && (
              <button
                type="button"
                className="btn btn-xs btn-ghost"
                onClick={() =>
                  send(`Let's discuss this item from the To do list.\n\n${describe(todo)}`, "ask")
                }
              >
                Discuss
              </button>
            )}
            {send && todo.kind === "finding" && (
              <button
                type="button"
                className="btn btn-xs btn-ghost"
                onClick={() =>
                  send(
                    `Please fix this review finding, then mark it done with the ${toolServer ? `${toolServer} ` : ""}resolve_todo tool (id ${todo.id}).\n\n${describe(todo)}`,
                    "agent",
                  )
                }
              >
                Fix
              </button>
            )}
          </>
        )}
      </div>
    </li>
  );
}

function Section({ title, items, ...actions }: { title: string; items: Todo[] } & ItemActions) {
  if (items.length === 0) return null;
  return (
    <section aria-label={title}>
      <h3 className="px-3 pt-2 text-[11px] font-semibold uppercase vt-muted">
        {title} · {items.length}
      </h3>
      <ul className="divide-y divide-base-200">
        {items.map((t) => (
          <Item key={t.id} todo={t} {...actions} />
        ))}
      </ul>
    </section>
  );
}

const NONE: Todo[] = [];

export function TodoView({
  backend,
  scope,
  chatId = null,
  refreshKey,
  onError = logError,
  onChanged,
  sendToAgent,
  chatForTodo,
  onOpenChat,
  toolServer,
}: TodoViewProps) {
  const [showDone, setShowDone] = useState(false);
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState("");
  const [detail, setDetail] = useState("");

  const open = useScopedLoad(scope.id, "open", () => backend.todosList(scope.id, false), {
    refreshKey,
  });
  // Closed items load only while "Show done" is on.
  const done = useScopedLoad(
    scope.id,
    showDone ? "done" : "hidden",
    async () =>
      showDone
        ? (await backend.todosList(scope.id, true)).filter((t) => t.status !== "open")
        : NONE,
    { refreshKey },
  );

  useEffect(() => {
    if (open.error) onError("Couldn't load the To do list", open.error);
  }, [open.error, onError]);
  useEffect(() => {
    if (done.error) onError("Couldn't load closed items", done.error);
  }, [done.error, onError]);

  const changed = () => {
    open.reload();
    done.reload();
    onChanged?.();
  };

  async function add() {
    try {
      await backend.todoAdd(scope.id, {
        kind: "task",
        title: title.trim(),
        detail: detail.trim(),
        file: null,
        line: null,
        severity: null,
      });
      setTitle("");
      setDetail("");
      setAdding(false);
      changed();
    } catch (e) {
      onError("Couldn't add the item", e);
    }
  }

  const send =
    sendToAgent &&
    ((text: string, mode: TodoSendMode) => {
      if (!chatId) {
        onError("Open a chat to send this to the agent.");
        return;
      }
      sendToAgent(chatId, text, mode).catch((e) => onError("Couldn't send to the agent", e));
    });
  const actions: ItemActions = {
    backend,
    onError,
    onChange: changed,
    send,
    chatForTodo,
    onOpenChat,
    toolServer,
  };
  const items = open.data ?? NONE;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="flex items-center gap-3 px-3 py-2 text-[12px]">
        <span className="vt-muted">What AI needs from you</span>
        <span className="flex-1" />
        <label className="flex items-center gap-1">
          <input
            type="checkbox"
            className="checkbox checkbox-xs"
            checked={showDone}
            onChange={(e) => setShowDone(e.target.checked)}
          />
          Show done
        </label>
        <button type="button" className="btn btn-xs" onClick={() => setAdding(!adding)}>
          Add
        </button>
      </div>
      {adding && (
        <div className="flex flex-col gap-2 px-3 pb-2">
          <input
            aria-label="Title"
            className="input input-sm w-full"
            placeholder="What needs doing"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
          <textarea
            aria-label="Detail"
            className="textarea textarea-sm w-full"
            placeholder="Details (optional)"
            value={detail}
            onChange={(e) => setDetail(e.target.value)}
          />
          <button
            type="button"
            className="btn btn-xs btn-primary self-start"
            disabled={!title.trim()}
            onClick={add}
          >
            Add item
          </button>
        </div>
      )}
      {open.data === null && !open.error && <p className="p-4 text-[12px] vt-muted">Loading…</p>}
      {open.data !== null && items.length === 0 && !showDone && (
        <p className="p-4 text-[12px] vt-muted">
          Nothing needs you right now. Agents add tasks only you can do or decide, and review
          findings, here.
        </p>
      )}
      <Section title="Findings" items={items.filter((t) => t.kind === "finding")} {...actions} />
      <Section title="Tasks" items={items.filter((t) => t.kind === "task")} {...actions} />
      {showDone && <Section title="Done" items={done.data ?? NONE} {...actions} />}
    </div>
  );
}
