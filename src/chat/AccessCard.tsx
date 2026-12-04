// The agent asked to use a folder the chat doesn't have: Allow adds it to the
// chat, Deny refuses. A folder that doesn't exist can't be allowed.
import type { AccessRequest } from "./types";

export function AccessCard({
  request,
  onAnswer,
}: {
  request: AccessRequest;
  onAnswer: (allow: boolean) => void;
}) {
  return (
    <fieldset
      aria-label="Access request"
      className="m-0 flex flex-col gap-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-[13px]"
    >
      <p className="m-0">
        Allow access to <span className="font-mono break-all">{request.path}</span>?
      </p>
      {request.reason && <p className="m-0 text-[12px] vt-muted">{request.reason}</p>}
      <div className="flex items-center gap-2">
        <button
          type="button"
          className="btn btn-primary btn-xs"
          disabled={!request.exists}
          onClick={() => onAnswer(true)}
        >
          Allow
        </button>
        <button type="button" className="btn btn-ghost btn-xs" onClick={() => onAnswer(false)}>
          Deny
        </button>
        {!request.exists && (
          <span className="text-[12px] text-error">That folder doesn't exist.</span>
        )}
      </div>
    </fieldset>
  );
}
