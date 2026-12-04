// Back/forward navigation history, like a browser's. Each app creates one
// store, decides what a "place" is (a view, a note, a chat...), pushes places
// as the user goes to them, and renders the current entry. HistoryButtons and
// useHistoryShortcuts drive back()/forward().
import { useSyncExternalStore } from "react";

export interface HistoryOptions<T> {
  /** Where history starts. */
  initial: T;
  /**
   * Whether two places are the same. Pushing the current place again is a
   * no-op. Default: structural equality via JSON.stringify.
   */
  same?: (a: T, b: T) => boolean;
  /** Most steps kept; the oldest are dropped first. Default 100. */
  max?: number;
  /**
   * Asked before push, back and forward move from `from` to `to` (e.g. to
   * confirm discarding unsaved edits). False stays put. A promise stays put
   * until it answers, then moves on true, unless history changed meanwhile.
   * `replace` and `reset` (redirects, start-overs) aren't asked.
   */
  canLeave?: (from: T, to: T) => boolean | Promise<boolean>;
}

export interface HistoryState<T> {
  entries: readonly T[];
  index: number;
  /** `entries[index]`. */
  current: T;
  canBack: boolean;
  canForward: boolean;
}

export interface HistoryStore<T> {
  /** A snapshot; the same object until the history changes. */
  getState(): HistoryState<T>;
  subscribe(listener: () => void): () => void;
  /**
   * Goes somewhere new: drops any forward steps and adds `entry`. Returns
   * false (and changes nothing) when `entry` is the same as the current place,
   * or `canLeave` said no or hasn't answered yet.
   */
  push(entry: T): boolean;
  /** Swaps the current step for `entry` (e.g. a redirect) without adding a step. */
  replace(entry: T): void;
  /** Steps back. Returns false at the start (or as `push` with `canLeave`). */
  back(): boolean;
  /** Steps forward. Returns false at the end (or as `push` with `canLeave`). */
  forward(): boolean;
  /** Starts over with a single step. No-op when history is already just `entry`. */
  reset(entry: T): void;
}

export const DEFAULT_HISTORY_MAX = 100;

const jsonSame = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

function snapshot<T>(entries: readonly T[], index: number): HistoryState<T> {
  return {
    entries,
    index,
    current: entries[index],
    canBack: index > 0,
    canForward: index < entries.length - 1,
  };
}

export function createHistory<T>({
  initial,
  same = jsonSame,
  max = DEFAULT_HISTORY_MAX,
  canLeave,
}: HistoryOptions<T>): HistoryStore<T> {
  if (!(max >= 1)) throw new Error(`createHistory: max must be at least 1 (got ${max})`);
  let state = snapshot([initial], 0);
  const listeners = new Set<() => void>();

  const set = (entries: readonly T[], index: number) => {
    state = snapshot(entries, index);
    for (const listener of listeners) listener();
  };

  /** Moves now when `canLeave` allows it; later when it answers yes (and nothing moved meanwhile). */
  const guarded = (to: T, move: () => void): boolean => {
    const ask = canLeave ? canLeave(state.current, to) : true;
    if (ask === true) {
      move();
      return true;
    }
    if (ask === false) return false;
    const asked = state;
    ask.then(
      (ok) => {
        if (ok && state === asked) move();
      },
      () => {},
    );
    return false;
  };

  const go = (delta: 1 | -1) => {
    const next = state.index + delta;
    if (next < 0 || next >= state.entries.length) return false;
    return guarded(state.entries[next], () => set(state.entries, next));
  };

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    push(entry) {
      if (same(state.current, entry)) return false;
      return guarded(entry, () => {
        const entries = [...state.entries.slice(0, state.index + 1), entry].slice(-max);
        set(entries, entries.length - 1);
      });
    },
    replace(entry) {
      if (same(state.current, entry)) return;
      const entries = [...state.entries];
      entries[state.index] = entry;
      set(entries, state.index);
    },
    back: () => go(-1),
    forward: () => go(1),
    reset(entry) {
      if (state.entries.length === 1 && same(state.current, entry)) return;
      set([entry], 0);
    },
  };
}

/**
 * Subscribes a component to a history store, or to one slice of it. The
 * selector must return a stable value for an unchanged state (a field such as
 * `s.current` or `s.canBack`, not a new object or array each call), or React
 * re-renders forever (useSyncExternalStore compares with Object.is).
 */
export function useHistory<T>(store: HistoryStore<T>): HistoryState<T>;
export function useHistory<T, S>(store: HistoryStore<T>, select: (state: HistoryState<T>) => S): S;
export function useHistory<T, S>(
  store: HistoryStore<T>,
  select?: (state: HistoryState<T>) => S,
): HistoryState<T> | S {
  const get = () => (select ? select(store.getState()) : store.getState());
  return useSyncExternalStore(store.subscribe, get, get);
}
