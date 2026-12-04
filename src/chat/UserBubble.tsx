// The user's message: right-aligned, primary-tinted bubble, with image
// thumbnails that open full size. Ported from Forge.
import { useEffect, useState } from "react";
import { basename } from "./paths";
import type { Turn } from "./turns";
import type { Attachment } from "./types";

type FileUrl = (path: string) => string;

function timeLabel(at?: string) {
  if (!at) return "";
  const d = new Date(at);
  return Number.isNaN(d.getTime())
    ? ""
    : d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function Lightbox({
  attachment,
  fileUrl,
  onClose,
}: {
  attachment: Attachment;
  fileUrl: FileUrl;
  onClose: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  const name = basename(attachment.path);
  return (
    <div
      role="dialog"
      aria-label={name}
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-8"
      onClick={onClose}
      onKeyDown={() => {}}
    >
      <img src={fileUrl(attachment.path)} alt={name} className="max-h-full max-w-full rounded" />
    </div>
  );
}

export function Thumbnails({
  attachments,
  fileUrl,
}: {
  attachments: Attachment[];
  fileUrl: FileUrl;
}) {
  const [open, setOpen] = useState<Attachment | null>(null);
  if (attachments.length === 0) return null;
  return (
    <div className="flex flex-wrap justify-end gap-2">
      {attachments.map((a) => (
        <button
          key={a.path}
          type="button"
          aria-label={`Open image ${basename(a.path)}`}
          onClick={() => setOpen(a)}
          className="overflow-hidden rounded-lg border vt-border"
        >
          <img src={fileUrl(a.path)} alt="" className="h-20 w-20 object-cover" />
        </button>
      ))}
      {open && <Lightbox attachment={open} fileUrl={fileUrl} onClose={() => setOpen(null)} />}
    </div>
  );
}

export function UserBubble({
  user,
  fileUrl,
}: {
  user: NonNullable<Turn["user"]>;
  /** A URL the webview can load for an attachment's path. */
  fileUrl: FileUrl;
}) {
  return (
    <div className="flex flex-col items-end gap-1">
      <div className="text-[11px] vt-muted">
        <span>You</span>
        {user.at && <span> · {timeLabel(user.at)}</span>}
      </div>
      <Thumbnails attachments={user.attachments} fileUrl={fileUrl} />
      {user.text && (
        <div className="max-w-[80%] whitespace-pre-wrap break-words rounded-2xl rounded-br-sm bg-primary/15 px-3 py-2 [overflow-wrap:anywhere]">
          {user.text}
        </div>
      )}
      {user.queued && (
        <div className="flex items-center gap-1.5 text-[11px] vt-muted">
          <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-warning" />
          Queued — the agent reads this after its current step
        </div>
      )}
    </div>
  );
}
