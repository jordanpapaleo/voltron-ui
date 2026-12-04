// Add or edit a model connection: a provider preset, the address, how the
// app signs in, a Test that lists the endpoint's models, and which models to
// offer. Used by Settings › Models (and an app's first-run setup). Ported
// from Forge; the engine calls come in as `actions`.
import { useMemo, useState } from "react";
import { MenuButton } from "../../chrome/MenuButton";
import { agentFor } from "../model-options";
import type { ApiStyle, ConnectionCheck, ConnectionModel, ConnectionView, SignIn } from "../types";
import type { ConnectionActions } from "./connections";
import { PRESETS, presetById } from "./presets";

const STYLES: { value: ApiStyle; label: string }[] = [
  { value: "anthropic", label: "Anthropic Messages (Claude Code)" },
  { value: "openai", label: "OpenAI Responses (Codex)" },
];
const SIGN_INS: { value: SignIn; label: string }[] = [
  { value: "none", label: "No key" },
  { value: "apiKey", label: "API key" },
  { value: "bearer", label: "Bearer token" },
];
const presetLabel = (id: string, name: string) => (id === "custom" ? "Custom" : name);

export interface ConnectionFormProps {
  /** Test, save and remove (`connectionActions(backend, onError)`). */
  actions: ConnectionActions;
  /** The connection being edited; absent when adding one. */
  editing?: ConnectionView;
  onDone: (saved: ConnectionView | null) => void;
}

export function ConnectionForm({ actions, editing, onDone }: ConnectionFormProps) {
  const { test, save, remove } = actions;
  const initial = editing?.connection;
  const [preset, setPreset] = useState(initial?.preset ?? "");
  const [name, setName] = useState(initial?.name ?? "");
  const [baseUrl, setBaseUrl] = useState(initial?.baseUrl ?? "");
  const [style, setStyle] = useState<ApiStyle>(initial?.style ?? "openai");
  const [signIn, setSignIn] = useState<SignIn>(initial?.signIn ?? "bearer");
  const [key, setKey] = useState("");
  const [chosen, setChosen] = useState<ConnectionModel[]>(initial?.models ?? []);
  const [result, setResult] = useState<ConnectionCheck | null>(null);
  const [filter, setFilter] = useState("");
  const [manualId, setManualId] = useState("");
  const [manualWindow, setManualWindow] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  function pickPreset(id: string) {
    const p = presetById(id);
    if (!p) return;
    setPreset(id);
    setName(p.name);
    setBaseUrl(p.baseUrl);
    setStyle(p.style);
    setSignIn(p.signIn);
    setResult(null);
  }

  async function runTest() {
    setBusy(true);
    setResult(
      await test({
        id: initial?.id ?? null,
        style,
        baseUrl: baseUrl.trim(),
        signIn,
        key: key.trim() || null,
      }),
    );
    setBusy(false);
  }

  async function submit() {
    setBusy(true);
    const view = await save(
      {
        id: initial?.id ?? "",
        name: name.trim(),
        style,
        baseUrl: baseUrl.trim(),
        signIn,
        models: chosen,
        preset: preset || null,
      },
      signIn === "none" ? null : key.trim() || null,
    );
    setBusy(false);
    if (view) onDone(view);
  }

  async function doDelete() {
    if (initial && (await remove(initial.id))) onDone(null);
  }

  function toggle(m: ConnectionModel) {
    setChosen((c) => (c.some((x) => x.id === m.id) ? c.filter((x) => x.id !== m.id) : [...c, m]));
  }

  function addManual() {
    const id = manualId.trim();
    if (!id || chosen.some((m) => m.id === id)) return;
    const n = Number.parseInt(manualWindow, 10);
    setChosen((c) => [
      ...c,
      { id, label: id, contextWindow: Number.isFinite(n) && n > 0 ? n : null },
    ]);
    setManualId("");
    setManualWindow("");
  }

  // Listed models, plus chosen ones the listing doesn't have (typed by hand).
  const listed = useMemo(() => {
    const all = [...(result?.models ?? [])];
    for (const m of chosen) if (!all.some((x) => x.id === m.id)) all.push(m);
    const q = filter.trim().toLowerCase();
    return q ? all.filter((m) => `${m.id} ${m.label}`.toLowerCase().includes(q)) : all;
  }, [result, chosen, filter]);

  const hint = presetById(preset)?.hint;
  const canSave = name.trim() && baseUrl.trim() && !busy;
  return (
    <div className="flex flex-col gap-3 rounded-md bg-base-200/40 p-3">
      {!editing && (
        <div className="flex items-center gap-2">
          <span className="w-24 text-[12px] vt-muted">Provider</span>
          <MenuButton<string>
            label="Provider"
            placeholder="Choose…"
            value={preset}
            options={PRESETS.map((p) => ({ value: p.id, label: presetLabel(p.id, p.name) }))}
            onChange={pickPreset}
          />
        </div>
      )}
      <label className="flex items-center gap-2">
        <span className="w-24 text-[12px] vt-muted">Name</span>
        <input
          aria-label="Name"
          className="input input-sm flex-1"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      <label className="flex items-center gap-2">
        <span className="w-24 text-[12px] vt-muted">Address</span>
        <input
          aria-label="Address"
          className="input input-sm flex-1 font-mono"
          placeholder="https://…"
          spellCheck={false}
          value={baseUrl}
          onChange={(e) => setBaseUrl(e.target.value)}
        />
      </label>
      <div className="flex items-center gap-2">
        <span className="w-24 text-[12px] vt-muted">API</span>
        <MenuButton<ApiStyle>
          label="API style"
          value={style}
          options={STYLES}
          onChange={setStyle}
        />
      </div>
      <div className="flex items-center gap-2">
        <span className="w-24 text-[12px] vt-muted">Sign-in</span>
        <MenuButton<SignIn>
          label="Sign-in"
          value={signIn}
          options={SIGN_INS}
          onChange={setSignIn}
        />
      </div>
      {signIn !== "none" && (
        <label className="flex items-center gap-2">
          <span className="w-24 text-[12px] vt-muted">Key</span>
          <input
            aria-label="API key"
            type="password"
            autoComplete="off"
            className="input input-sm flex-1 font-mono"
            placeholder={editing?.hasKey ? "Saved in Keychain" : "Paste the key"}
            value={key}
            onChange={(e) => setKey(e.target.value)}
          />
        </label>
      )}
      <p className="text-[12px] vt-muted">
        {hint ? `${hint} ` : ""}Runs in {agentFor(style) === "Claude Code" ? "Claude" : "OpenAI"}{" "}
        chats through {agentFor(style)}. Keys are kept in your macOS Keychain.
      </p>
      <div className="flex items-center gap-2">
        <button
          type="button"
          className="btn btn-xs"
          disabled={busy || !baseUrl.trim()}
          onClick={runTest}
        >
          Test
        </button>
        {result?.reachable && (
          <span className="flex items-center gap-2 text-[12px] font-medium">
            <span aria-hidden="true" className="h-2 w-2 rounded-full bg-success" />
            {`Reachable · ${result.models.length} models`}
          </span>
        )}
        {result && !result.reachable && (
          <span role="alert" className="flex items-start gap-2 text-[12px]">
            <span aria-hidden="true" className="mt-1 h-2 w-2 rounded-full bg-error" />
            {result.error}
          </span>
        )}
      </div>
      {listed.length > 0 || filter ? (
        <div className="flex flex-col gap-2">
          <input
            aria-label="Filter models"
            className="input input-xs w-full"
            placeholder="Filter models"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          <fieldset
            aria-label="Models to offer"
            className="flex max-h-48 flex-col gap-1 overflow-y-auto"
          >
            {listed.map((m) => (
              <label key={m.id} className="flex items-center gap-2 text-[12px]">
                <input
                  type="checkbox"
                  className="checkbox checkbox-xs"
                  checked={chosen.some((x) => x.id === m.id)}
                  onChange={() => toggle(m)}
                  aria-label={m.label}
                />
                <span>{m.label}</span>
                {m.label !== m.id && <code className="vt-muted">{m.id}</code>}
              </label>
            ))}
          </fieldset>
          <p className="text-[12px] vt-muted">
            {chosen.length === 0
              ? "None chosen: every listed model is offered."
              : `${chosen.length} chosen.`}
          </p>
        </div>
      ) : null}
      <div className="flex items-center gap-2">
        <input
          aria-label="Model ID"
          className="input input-xs flex-1 font-mono"
          placeholder="Add a model ID"
          spellCheck={false}
          value={manualId}
          onChange={(e) => setManualId(e.target.value)}
        />
        <input
          aria-label="Context window (tokens)"
          type="number"
          min={1}
          className="input input-xs min-w-0 flex-1"
          placeholder="Context (tokens)"
          value={manualWindow}
          onChange={(e) => setManualWindow(e.target.value)}
        />
        <button
          type="button"
          className="btn btn-xs"
          disabled={!manualId.trim()}
          onClick={addManual}
        >
          Add model
        </button>
      </div>
      <div className="flex items-center gap-2">
        <button
          type="button"
          className="btn btn-xs btn-primary"
          disabled={!canSave}
          onClick={submit}
        >
          Save
        </button>
        <button type="button" className="btn btn-xs" onClick={() => onDone(null)}>
          Cancel
        </button>
        {editing &&
          (confirmDelete ? (
            <span className="ml-auto flex items-center gap-2 text-[12px]">
              Delete {initial?.name}?
              <button
                type="button"
                aria-label={`Delete ${initial?.name}`}
                className="btn btn-xs btn-error"
                onClick={doDelete}
              >
                Delete
              </button>
              <button type="button" className="btn btn-xs" onClick={() => setConfirmDelete(false)}>
                Keep
              </button>
            </span>
          ) : (
            <button
              type="button"
              className="btn btn-xs btn-ghost ml-auto"
              onClick={() => setConfirmDelete(true)}
            >
              Delete
            </button>
          ))}
      </div>
    </div>
  );
}
