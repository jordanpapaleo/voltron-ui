// The message box: text, image attachments, mode/model pickers, context
// meter and Send. Enter sends, Shift+Enter makes a new line. Ported from Forge.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { MenuButton } from "../chrome/MenuButton";
import type { ChatBackend } from "./backend";
import { ArrowUpIcon, CodeBranchIcon, PlusIcon, TimesIcon } from "./icons";
import { type ModelOption, optionsFor, SIGN_IN } from "./model-options";
import { type Choice, choiceKey, parseChoice, type Runtime, toSendOptions } from "./models";
import { filterSlash, type SlashItem } from "./slash";
import type { AgentMode, Attachment, SendOptions } from "./types";

export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_IMAGES = 20;

/** The name the engine reads an image's type from. */
const IMAGE_NAMES: Record<string, string> = {
  "image/png": "image.png",
  "image/jpeg": "image.jpg",
  "image/gif": "image.gif",
  "image/webp": "image.webp",
};

const MODES: { id: AgentMode; label: string }[] = [
  { id: "agent", label: "Agent" },
  { id: "plan", label: "Plan" },
  { id: "ask", label: "Ask" },
];

const MAX_SLASH = 8;

export function Composer({
  backend,
  chatId,
  modelOptions: allModelOptions,
  onError = () => {},
  contextPercent,
  onSend,
  slashItems = [],
  runtime = "claude-code",
  locked = false,
  onRuntimeChange,
  initialChoice,
  branch = null,
  onContextClick,
  placeholder = "Send a follow-up",
}: {
  /** Saves attachments and gives their preview URLs. */
  backend: ChatBackend;
  chatId: string;
  /** Every model option (`useModelOptions`); a started chat shows only its family's. */
  modelOptions: ModelOption[];
  /** A rejected image or a failed save. */
  onError?: (message: string, error?: unknown) => void;
  contextPercent: number | null;
  /**
   * Sends the message. The box clears at once; if the promise rejects, the
   * text and images come back (the text only into an empty box).
   */
  onSend: (text: string, attachments: Attachment[], options: SendOptions) => Promise<void> | void;
  /** What the `/` menu offers. */
  slashItems?: SlashItem[];
  /** The chat's agent: Claude Code or Codex (OpenAI). */
  runtime?: Runtime;
  /** The chat has started, so it can't switch model family. */
  locked?: boolean;
  /** An OpenAI/Claude model was picked in an empty chat of the other family. */
  onRuntimeChange?: (runtime: Runtime) => void;
  /** The model to start on (the chat's last one, or the defaults). */
  initialChoice?: Choice;
  /** The primary folder's branch, shown under the box; null outside git. */
  branch?: string | null;
  /** The context meter was clicked (Forge: opens the Usage tab). */
  onContextClick?: () => void;
  /** The empty box's hint (Forge: "Send a follow-up — @ to add files, folders or Helm notes"). */
  placeholder?: string;
}) {
  const [text, setText] = useState("");
  const [images, setImages] = useState<Attachment[]>([]);
  const [mode, setMode] = useState<AgentMode>("agent");
  const start = initialChoice ?? { runtime, model: null, connection: null };
  const [choice, setChoice] = useState<Choice>(start);
  // Once the user picks a model here, a changed starting choice (the chat
  // switching family because of that pick) mustn't override it.
  const picked = useRef(false);
  // A different starting choice (the chat loaded, or the defaults changed).
  const startKey = choiceKey(start);
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed by startKey
  useEffect(() => {
    if (!picked.current) setChoice(start);
  }, [startKey]);
  // The chat's family changed elsewhere (switched): its default model.
  useEffect(() => {
    setChoice((c) => (c.runtime === runtime ? c : { runtime, model: null, connection: null }));
  }, [runtime]);
  const modelOptions = optionsFor(allModelOptions, locked ? runtime : undefined);
  function pickModel(value: string) {
    if (value === SIGN_IN) return;
    const c = parseChoice(value);
    if (!c) return;
    picked.current = true;
    setChoice(c);
    if (c.runtime !== runtime) onRuntimeChange?.(c.runtime);
  }
  const [slashIndex, setSlashIndex] = useState(0);
  const [slashClosed, setSlashClosed] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  // The box fits its text: five lines at least, ten at most, then it scrolls
  // (the min/max are CSS; this sets the height between them).
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-measures when the text changes
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [text]);
  // `/name` being typed at the very start, before any space.
  // Matches "/re" and "/"; not "hi /re" (not at the start) or "/re x" (a space ended the name).
  const slashQuery = /^\/(\S*)$/.exec(text)?.[1];
  const slashMatches =
    slashQuery === undefined || slashClosed
      ? []
      : filterSlash(slashItems, slashQuery).slice(0, MAX_SLASH);
  const slashOpen = slashMatches.length > 0;

  function pickSlash(item: SlashItem) {
    setText(`/${item.name} `);
    setSlashIndex(0);
    box.current?.focus();
  }

  // Images (saved and still saving) belong to a draft generation; sending
  // starts the next one. A save that finishes after its draft was sent goes
  // with that message, never into the new draft.
  const count = useRef(0);
  const sending = useRef(false);
  const generation = useRef(0);
  const saves = useRef(new Set<Promise<Attachment | null>>());
  const [saving, setSaving] = useState(0);
  // Each message goes out after the one before (one may wait on its images).
  const lastSubmit = useRef<Promise<unknown>>(Promise.resolve());
  const waiting = useRef(0);
  const current = useRef({ text, images, saving });
  current.current = { text, images, saving };
  count.current = images.length + saving;

  function addFiles(files: File[]) {
    for (const file of files) {
      if (!IMAGE_TYPES.includes(file.type)) {
        onError("Images must be PNG, JPEG, GIF or WebP.");
        continue;
      }
      if (file.size > MAX_IMAGE_BYTES) {
        onError("Images must be 5 MB or smaller.");
        continue;
      }
      if (count.current >= MAX_IMAGES) {
        onError(`Attach at most ${MAX_IMAGES} images per message.`);
        return;
      }
      count.current += 1;
      const draft = generation.current;
      const live = () => draft === generation.current;
      setSaving((n) => n + 1);
      // Resolves to the image when its draft was sent while it saved (the send
      // takes it), else null (it joined the draft here).
      const save: Promise<Attachment | null> = Promise.resolve().then(async () => {
        try {
          const bytes = Array.from(new Uint8Array(await file.arrayBuffer()));
          const saved = await backend.attachmentSave({
            name: IMAGE_NAMES[file.type],
            bytes,
            chatId,
          });
          if (!live()) return saved;
          // A restored draft may have filled the slots meanwhile.
          if (current.current.images.length >= MAX_IMAGES) {
            onError(`Attach at most ${MAX_IMAGES} images per message.`);
          } else {
            setImages((cur) => (cur.length >= MAX_IMAGES ? cur : [...cur, saved]));
          }
        } catch (e) {
          onError("Couldn't attach the image", e);
        } finally {
          if (live()) setSaving((n) => n - 1);
          saves.current.delete(save);
        }
        return null;
      });
      saves.current.add(save);
    }
  }

  const canSend = text.trim().length > 0 || images.length > 0 || saving > 0;

  function send() {
    if (!canSend || sending.current) return;
    sending.current = true;
    queueMicrotask(() => {
      sending.current = false;
    });
    const draft = { text: text.trim(), images };
    const options = toSendOptions(choice, mode);
    const pending = [...saves.current];
    generation.current += 1;
    saves.current = new Set();
    setText("");
    setImages([]);
    setSaving(0);
    count.current = 0;
    if (pending.length === 0 && waiting.current === 0) {
      submit(draft.text, draft.images, options);
      return;
    }
    // Send waits for this draft's images still saving, and goes out after
    // any earlier send that is still waiting.
    waiting.current += 1;
    lastSubmit.current = Promise.all([Promise.all(pending), lastSubmit.current])
      .then(([late]) => {
        const attachments = [...draft.images, ...late.filter((a): a is Attachment => a !== null)];
        if (draft.text || attachments.length > 0) submit(draft.text, attachments, options);
      })
      .finally(() => {
        waiting.current -= 1;
      });
  }

  function submit(text: string, attachments: Attachment[], options: SendOptions) {
    let sent: Promise<void> | void;
    try {
      sent = onSend(text, attachments, options);
    } catch {
      sent = Promise.reject();
    }
    Promise.resolve(sent).catch(() => {
      // The sender reported the failure; bring the draft back. Typed text
      // since then wins over the old text.
      if (!current.current.text.trim()) setText(text);
      // The images attached since come first; restored ones fill the slots
      // left (counting saves in flight), newest kept.
      const now = current.current;
      const room = Math.max(0, MAX_IMAGES - now.images.length - now.saving);
      const back = attachments.filter((a) => !now.images.includes(a));
      const restored = back.slice(Math.max(0, back.length - room));
      if (restored.length < back.length) {
        onError(
          `Attach at most ${MAX_IMAGES} images per message: ${back.length - restored.length} of the unsent images weren't put back.`,
        );
      }
      setImages((cur) => [...cur, ...restored.filter((a) => !cur.includes(a))]);
    });
  }

  return (
    <>
      <fieldset
        aria-label="Composer"
        className="vt-composer m-0 flex min-w-0 flex-col gap-2 rounded-xl p-2"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          addFiles(Array.from(e.dataTransfer?.files ?? []));
        }}
      >
        {images.length > 0 && (
          <div className="flex flex-wrap gap-2 px-1">
            {images.map((img, i) => (
              <div key={img.path} className="relative">
                <img
                  src={backend.fileUrl(img.path)}
                  alt=""
                  className="h-14 w-14 rounded-md border vt-border object-cover"
                />
                <button
                  type="button"
                  aria-label={`Remove image ${i + 1}`}
                  className="absolute -right-1.5 -top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-base-300"
                  onClick={() => setImages((cur) => cur.filter((x) => x.path !== img.path))}
                >
                  <TimesIcon className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
        )}
        {slashOpen && (
          <div
            id="slash-menu"
            role="listbox"
            aria-label="Commands"
            className="flex max-h-64 flex-col overflow-y-auto rounded-lg border vt-border bg-base-200 py-1 text-[13px]"
          >
            {slashMatches.map((item, i) => (
              <div
                key={item.name}
                role="option"
                aria-selected={i === slashIndex}
                tabIndex={-1}
                onMouseDown={(e) => {
                  e.preventDefault();
                  pickSlash(item);
                }}
                onKeyDown={() => {}}
                className={`flex cursor-pointer items-center justify-between px-3 py-1 ${i === slashIndex ? "bg-base-300" : ""}`}
              >
                <span className="font-mono">/{item.name}</span>
                <span className="text-[11px] vt-muted">{item.kind}</span>
              </div>
            ))}
          </div>
        )}
        <label className="flex flex-col">
          <span className="sr-only">Message the agent</span>
          <textarea
            rows={5}
            value={text}
            placeholder={placeholder}
            className="min-h-[calc(5lh_+_0.5rem)] max-h-[calc(10lh_+_0.5rem)] resize-none overflow-y-auto bg-transparent px-2 py-1 outline-none"
            style={{ fontSize: "var(--chat-font-size, 14px)" }}
            ref={box}
            aria-controls={slashOpen ? "slash-menu" : undefined}
            onChange={(e) => {
              setText(e.target.value);
              setSlashClosed(false);
              setSlashIndex(0);
            }}
            onPaste={(e) => {
              const files = Array.from(e.clipboardData?.items ?? [])
                .filter((it) => it.kind === "file")
                .map((it) => it.getAsFile())
                .filter((f): f is File => !!f);
              if (files.length > 0) {
                e.preventDefault();
                addFiles(files);
              }
            }}
            onKeyDown={(e) => {
              if (slashOpen) {
                if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                  e.preventDefault();
                  const n = slashMatches.length;
                  setSlashIndex((i) => (i + (e.key === "ArrowDown" ? 1 : n - 1)) % n);
                  return;
                }
                if ((e.key === "Enter" && !e.shiftKey) || e.key === "Tab") {
                  e.preventDefault();
                  pickSlash(slashMatches[Math.min(slashIndex, slashMatches.length - 1)]);
                  return;
                }
                if (e.key === "Escape") {
                  e.preventDefault();
                  e.stopPropagation();
                  setSlashClosed(true);
                  return;
                }
              }
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                send();
              }
            }}
          />
        </label>
        <div className="flex items-center gap-2 text-[12px]">
          <label className="vt-icon-button cursor-pointer" title="Attach images">
            <PlusIcon />
            <input
              type="file"
              multiple
              aria-label="Attach images"
              accept={IMAGE_TYPES.join(",")}
              className="sr-only"
              onChange={(e) => {
                addFiles(Array.from(e.target.files ?? []));
                e.target.value = "";
              }}
            />
          </label>
          <MenuButton
            label="Mode"
            value={mode}
            options={MODES.map((m) => ({ value: m.id, label: m.label }))}
            onChange={setMode}
          />
          <span className="flex-1" />
          {contextPercent !== null && (
            <button
              type="button"
              aria-label={`${contextPercent}% context — show usage`}
              className="vt-muted hover:text-base-content hover:underline"
              onClick={onContextClick}
            >
              {contextPercent}% context
            </button>
          )}
          <MenuButton
            label="Model"
            value={choiceKey(choice)}
            options={modelOptions}
            onChange={pickModel}
          />
          <button
            type="button"
            aria-label="Send"
            className="btn btn-primary btn-sm btn-circle"
            disabled={!canSend}
            onClick={send}
          >
            <ArrowUpIcon />
          </button>
        </div>
      </fieldset>
      {branch && (
        <div
          role="note"
          aria-label="Branch"
          className="flex items-center gap-1 px-2 pt-1 font-mono text-[11px] vt-muted"
        >
          <CodeBranchIcon className="h-3.5 w-3.5" />
          <span className="truncate">{branch}</span>
        </div>
      )}
    </>
  );
}
