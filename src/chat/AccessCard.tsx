// The agent asked to use a folder the chat doesn't have: Allow adds it to the
// chat, Deny refuses. A folder that doesn't exist can't be allowed, so Allow
// is hidden and the card says why. The card names the real folder Allow
// grants, and the symlink it was asked through. An answer the app refuses is
// shown in the card.
import { useRef, useState } from "react";
import type { AccessRequest } from "./types";

export function AccessCard({
  request,
  onAnswer,
}: {
  request: AccessRequest;
  onAnswer: (allow: boolean) => Promise<void> | void;
}) {
  const [error, setError] = useState<string | null>(null);
  // One answer at a time: the buttons are hidden while it is on its way.
  const [answering, setAnswering] = useState(false);
  const busy = useRef(false);
  const answer = async (allow: boolean) => {
    if (busy.current) return;
    busy.current = true;
    setAnswering(true);
    setError(null);
    try {
      await onAnswer(allow);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      busy.current = false;
      setAnswering(false);
    }
  };
  return (
    <fieldset
      aria-label="Access request"
      className="m-0 flex flex-col gap-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-[13px]"
    >
      <p className="m-0">
        Allow access to <span className="font-mono break-all">{request.path}</span>?
        {request.requested && request.requested !== request.path && (
          <>
            {" "}
            <span className="vt-muted">
              (via symlink <span className="font-mono break-all">{request.requested}</span>)
            </span>
          </>
        )}
      </p>
      {request.changedFrom && (
        <p className="m-0 text-[12px] text-warning">
          <span className="font-mono break-all">{request.requested}</span> changed after it was
          asked for: it led to <span className="font-mono break-all">{request.changedFrom}</span>.
        </p>
      )}
      {request.reason && <p className="m-0 text-[12px] vt-muted">{request.reason}</p>}
      <div className="flex items-center gap-2">
        {request.exists && !answering && (
          <button type="button" className="btn btn-primary btn-xs" onClick={() => answer(true)}>
            Allow
          </button>
        )}
        {!answering && (
          <button type="button" className="btn btn-ghost btn-xs" onClick={() => answer(false)}>
            Deny
          </button>
        )}
        {answering && <span className="text-[12px] vt-muted">Answering…</span>}
        {!request.exists && (
          <span className="text-[12px] text-error">That folder doesn't exist.</span>
        )}
      </div>
      {error && (
        <p role="alert" className="m-0 text-[12px] text-error">
          Couldn't answer: {error}
        </p>
      )}
    </fieldset>
  );
}
