// An in-memory CodeBackend for tests. Calls are recorded by method name with
// named args; `handle` overrides a method; `exitTerminal` ends a session.
import type { CodeBackend, CodeScope, SigningInfo } from "../code/backend";

type Method = Exclude<keyof CodeBackend, "onTerminalExit">;

const PARAMS: Record<Method, string[]> = {
  filesList: ["folderId", "dir"],
  filePreview: ["folderId", "path"],
  fileOpenInVscode: ["folderId", "path"],
  revealItemInDir: ["path"],
  gitChanges: ["scopeId"],
  gitFileDiff: ["folderId", "path"],
  gitCommitPush: ["folderId", "paths", "message"],
  gitPush: ["folderId"],
  gitBranchInfo: ["folderId"],
  gitCommitsSince: ["folderId", "base"],
  ghStatus: ["folderId"],
  ghSignIn: ["scopeId", "host"],
  ghPr: ["folderId"],
  ghRecentPrs: ["folderId"],
  ghReviewComments: ["folderId", "prUrl"],
  ghCreatePr: ["folderId", "title", "body", "draft", "base", "chatId"],
  openUrl: ["url"],
};

// biome-ignore lint/suspicious/noExplicitAny: defaults for every method's own signature
const DEFAULTS: Record<Method, (...args: any[]) => unknown> = {
  filesList: () => [],
  filePreview: () => ({ text: "", binary: false, truncated: false }),
  fileOpenInVscode: () => undefined,
  revealItemInDir: () => undefined,
  gitChanges: () => [],
  gitFileDiff: () => ({ hunks: [], truncated: false, binary: false }),
  gitCommitPush: () => ({ commit: "abc1234", pushed: true, pushError: null, signed: false }),
  gitPush: () => true,
  gitBranchInfo: () => ({ branch: "main", base: "main", ahead: 0, hasUpstream: true }),
  gitCommitsSince: () => [],
  ghStatus: () => ({
    installed: false,
    host: null,
    loggedIn: false,
    repo: null,
    reason: null,
    knownHost: true,
  }),
  ghSignIn: () => ({ id: "t1", title: "gh auth login" }),
  ghPr: () => null,
  ghRecentPrs: () => [],
  ghReviewComments: () => [],
  ghCreatePr: () => null,
  openUrl: () => undefined,
};

export interface FakeCodeBackend extends CodeBackend {
  calls: { cmd: Method; args: Record<string, unknown> }[];
  /** Replaces a method (sync or async; a throw rejects). */
  // biome-ignore lint/suspicious/noExplicitAny: handlers may return plain values
  handle<K extends Method>(name: K, impl: (...args: Parameters<CodeBackend[K]>) => any): void;
  exitTerminal(id: string): void;
}

export function fakeCodeBackend(): FakeCodeBackend {
  const impls: Partial<Record<Method, (...args: unknown[]) => unknown>> = {};
  const exitListeners = new Set<(id: string) => void>();
  const fake = {
    calls: [] as FakeCodeBackend["calls"],
    handle(name: Method, impl: (...args: unknown[]) => unknown) {
      impls[name] = impl;
    },
    exitTerminal(id: string) {
      for (const l of exitListeners) l(id);
    },
    onTerminalExit(listener: (id: string) => void) {
      exitListeners.add(listener);
      return () => {
        exitListeners.delete(listener);
      };
    },
  } as unknown as FakeCodeBackend;
  for (const name of Object.keys(PARAMS) as Method[]) {
    (fake as unknown as Record<string, unknown>)[name] = async (...args: unknown[]) => {
      fake.calls.push({
        cmd: name,
        args: Object.fromEntries(PARAMS[name].map((p, i) => [p, args[i]])),
      });
      return (impls[name] ?? DEFAULTS[name])(...args);
    };
  }
  return fake;
}

export function codeScope(over: Partial<CodeScope> = {}): CodeScope {
  return {
    id: "w1",
    folders: [
      { id: "f1", path: "/code/reno-fitness-lab", name: "reno-fitness-lab", exists: true },
      { id: "f2", path: "/code/rfl-infra", name: "rfl-infra", exists: true },
    ],
    ...over,
  };
}

export const unsigned: SigningInfo = {
  enabled: false,
  format: "Gpg",
  program: null,
  keyConfigured: false,
  onePassword: false,
};

/** A promise you resolve later (for out-of-order responses). */
export function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}
