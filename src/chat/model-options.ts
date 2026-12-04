// Every model a chat can run, for the composer's picker (and an app's "New
// chats use" setting): Claude, OpenAI (Codex), and each connection's models
// under "<name> · Claude Code" or "<name> · Codex". Ported from Forge.
import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import type { MenuOption } from "../chrome/MenuButton";
import type { ChatBackend } from "./backend";
import { choiceKey, type Runtime } from "./models";
import type {
  ApiStyle,
  CodexStatus,
  Connection,
  ConnectionCheck,
  ConnectionDraft,
  ConnectionModel,
  ConnectionView,
} from "./types";

export const CLAUDE_MODELS: { id: string | null; label: string }[] = [
  { id: null, label: "Default model" },
  { id: "claude-opus-5-5", label: "Claude Opus 5.5" },
  { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5" },
  { id: "claude-haiku-5-5", label: "Claude Haiku 5.5" },
  { id: "claude-fable-5-2", label: "Claude Fable 5.2" },
];

/** The value of the "Sign in with ChatGPT…" entry (not a choice). */
export const SIGN_IN = "sign-in";

/** A model picker entry, valued by choice key, with the agent it runs on. */
export type ModelOption = MenuOption<string> & { runtime: Runtime };

/** What the options are built from. */
export interface ModelSources {
  codex: CodexStatus | null;
  views: ConnectionView[];
  /** The last check of each saved connection, by id. */
  checks: Record<string, ConnectionCheck>;
}

export const agentFor = (style: ApiStyle) => (style === "anthropic" ? "Claude Code" : "Codex");

/** The models a connection offers: the chosen ones, else all it listed. */
export function offeredModels(
  view: ConnectionView,
  check: ConnectionCheck | undefined,
): ConnectionModel[] {
  if (view.connection.models.length > 0) return view.connection.models;
  return check?.reachable ? check.models : [];
}

/** Every option, in picker order. `onSignIn` runs for "Sign in with ChatGPT…". */
export function buildModelOptions(
  { codex, views, checks }: ModelSources,
  onSignIn?: () => void,
): ModelOption[] {
  const connectionGroups = (runtime: Runtime) => {
    const out: ModelOption[] = [];
    const style = runtime === "claude-code" ? "anthropic" : "openai";
    for (const v of views.filter((v) => v.connection.style === style)) {
      const group = `${v.connection.name} · ${agentFor(style)}`;
      for (const m of offeredModels(v, checks[v.connection.id])) {
        out.push({
          value: choiceKey({ runtime, model: m.id, connection: v.connection.id }),
          label: m.label,
          group,
          runtime,
        });
      }
    }
    return out;
  };

  const options: ModelOption[] = [];
  for (const m of CLAUDE_MODELS) {
    options.push({
      value: choiceKey({ runtime: "claude-code", model: m.id, connection: null }),
      label: m.label,
      group: "Claude",
      runtime: "claude-code",
    });
  }
  options.push(...connectionGroups("claude-code"));
  if (codex) {
    if (!codex.installed || !codex.signedIn) {
      options.push({
        value: SIGN_IN,
        label: "Sign in with ChatGPT…",
        group: "OpenAI",
        runtime: "codex",
        onSelect: () => onSignIn?.(),
      });
    } else {
      const def = codex.models.find((m) => m.isDefault);
      options.push({
        value: choiceKey({ runtime: "codex", model: null, connection: null }),
        label: def ? `Default (${def.label})` : "Default model",
        group: "OpenAI",
        runtime: "codex",
      });
      for (const m of codex.models) {
        options.push({
          value: choiceKey({ runtime: "codex", model: m.id, connection: null }),
          label: m.label,
          group: "OpenAI",
          runtime: "codex",
        });
      }
    }
  }
  options.push(...connectionGroups("codex"));
  return options;
}

/** Only one agent's options (a started chat can't switch family). */
export function optionsFor(options: ModelOption[], only?: Runtime): ModelOption[] {
  return only ? options.filter((o) => o.runtime === only) : options;
}

const draftOf = (c: Connection): ConnectionDraft => ({
  id: c.id,
  style: c.style,
  baseUrl: c.baseUrl,
  signIn: c.signIn,
  key: null,
});

type ErrorReporter = (message: string, error?: unknown) => void;

/**
 * The Codex status and connections behind the model options, loaded once per
 * backend and shared by every picker (and the Models settings section).
 */
export interface ModelSourceStore {
  getState(): ModelSources;
  subscribe(listener: () => void): () => void;
  /** Loads once; `force` asks the engine again. Connections are checked in the background. */
  load(options?: { force?: boolean; onError?: ErrorReporter }): Promise<void>;
  /** Replaces parts of the state (e.g. after a sign-in or a saved connection). */
  update(patch: Partial<ModelSources>): void;
  /** Re-checks one saved connection's models. */
  check(id: string, onError?: ErrorReporter): Promise<void>;
}

const stores = new WeakMap<ChatBackend, ModelSourceStore>();

export function modelSources(backend: ChatBackend): ModelSourceStore {
  const existing = stores.get(backend);
  if (existing) return existing;
  let state: ModelSources = { codex: null, views: [], checks: {} };
  let loaded = false;
  let inflight: Promise<void> | null = null;
  const listeners = new Set<() => void>();
  const set = (patch: Partial<ModelSources>) => {
    state = { ...state, ...patch };
    for (const l of listeners) l();
  };
  const store: ModelSourceStore = {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    update: set,
    async check(id, onError) {
      const view = state.views.find((v) => v.connection.id === id);
      if (!view) return;
      try {
        const result = await backend.connectionTest(draftOf(view.connection));
        set({ checks: { ...state.checks, [id]: result } });
      } catch (e) {
        onError?.(`Couldn't check ${view.connection.name}`, e);
      }
    },
    load({ force = false, onError } = {}) {
      if (!force && loaded) return Promise.resolve();
      if (!force && inflight) return inflight;
      inflight = (async () => {
        const [status, views] = await Promise.allSettled([
          backend.agentsStatus(),
          backend.connectionsList(),
        ]);
        if (status.status === "fulfilled") set({ codex: status.value.codex });
        else onError?.("Couldn't check Codex", status.reason);
        if (views.status === "fulfilled") {
          set({ views: views.value });
          for (const v of views.value) void store.check(v.connection.id, onError);
        } else {
          onError?.("Couldn't load model connections", views.reason);
        }
        // A failure is retried by the next load, so a startup hiccup doesn't
        // hide the options for the session.
        loaded = status.status === "fulfilled" && views.status === "fulfilled";
      })().finally(() => {
        inflight = null;
      });
      return inflight;
    },
  };
  stores.set(backend, store);
  return store;
}

/**
 * The model picker's options for a backend: loads the Codex status and the
 * connections once and stays current. `onSignIn` runs for "Sign in with
 * ChatGPT…" (e.g. opens Settings › Models).
 */
export function useModelOptions(
  backend: ChatBackend,
  options: { onSignIn?: () => void; onError?: ErrorReporter } = {},
): ModelOption[] {
  const source = modelSources(backend);
  const state = useSyncExternalStore(source.subscribe, source.getState);
  const onError = useRef(options.onError);
  onError.current = options.onError;
  const onSignIn = useRef(options.onSignIn);
  onSignIn.current = options.onSignIn;
  useEffect(() => {
    void source.load({ onError: (m, e) => onError.current?.(m, e) });
  }, [source]);
  return useMemo(() => buildModelOptions(state, () => onSignIn.current?.()), [state]);
}
