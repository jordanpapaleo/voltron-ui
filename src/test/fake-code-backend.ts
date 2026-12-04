// An in-memory CodeBackend for tests. Calls are recorded by method name with
// named args; `handle` overrides a method; `exitTerminal` ends a session. A
// TodoBackend fake (`fakeTodoBackend`) works the same way.
import type {
  CodeBackend,
  CodeScope,
  NewTodo,
  SigningInfo,
  Todo,
  TodoBackend,
  TodoStatus,
} from "../code/backend";

type Method = Exclude<keyof CodeBackend, "onTerminalExit" | "fileAssetUrl">;

const PARAMS: Record<Method, string[]> = {
  filesList: ["folderId", "dir"],
  filePreview: ["folderId", "path"],
  fileWrite: ["scopeId", "folderId", "path", "contents", "expectedVersion"],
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
  confirm: ["message"],
};

// biome-ignore lint/suspicious/noExplicitAny: defaults for every method's own signature
const DEFAULTS: Record<Method, (...args: any[]) => unknown> = {
  filesList: () => [],
  filePreview: () => ({ text: "", binary: false, truncated: false }),
  fileWrite: () => null,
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
  confirm: () => true,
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

type TodoMethod = keyof TodoBackend;

const TODO_PARAMS: Record<TodoMethod, string[]> = {
  todosList: ["scopeId", "includeClosed"],
  todoAdd: ["scopeId", "item"],
  todoSetStatus: ["id", "status", "note"],
};

/** A To do item for tests (an open task by default). */
export function todo(over: Partial<Todo> = {}): Todo {
  return {
    id: "t1",
    workspaceId: "w1",
    chatId: "c1",
    kind: "task",
    title: "Add STRIPE_KEY to .env",
    detail: "Checkout needs it.",
    file: null,
    line: null,
    severity: null,
    status: "open",
    note: null,
    createdAt: "2026-12-02T10:00:00Z",
    updatedAt: "2026-12-02T10:00:00Z",
    ...over,
  };
}

export interface FakeTodoBackend extends TodoBackend {
  calls: { cmd: TodoMethod; args: Record<string, unknown> }[];
  /** Replaces a method (sync or async; a throw rejects). */
  // biome-ignore lint/suspicious/noExplicitAny: handlers may return plain values
  handle<K extends TodoMethod>(name: K, impl: (...args: Parameters<TodoBackend[K]>) => any): void;
}

/** An in-memory TodoBackend: lists nothing, and echoes adds and status changes. */
export function fakeTodoBackend(): FakeTodoBackend {
  // biome-ignore lint/suspicious/noExplicitAny: defaults for every method's own signature
  const defaults: Record<TodoMethod, (...args: any[]) => unknown> = {
    todosList: () => [],
    todoAdd: (_scopeId, item: NewTodo) => todo({ id: "new", ...item }),
    todoSetStatus: (id: string, status: TodoStatus, note: string | null) =>
      todo({ id, status, note }),
  };
  const impls: Partial<Record<TodoMethod, (...args: unknown[]) => unknown>> = {};
  const fake = {
    calls: [] as FakeTodoBackend["calls"],
    handle(name: TodoMethod, impl: (...args: unknown[]) => unknown) {
      impls[name] = impl;
    },
  } as unknown as FakeTodoBackend;
  for (const name of Object.keys(TODO_PARAMS) as TodoMethod[]) {
    (fake as unknown as Record<string, unknown>)[name] = async (...args: unknown[]) => {
      fake.calls.push({
        cmd: name,
        args: Object.fromEntries(TODO_PARAMS[name].map((p, i) => [p, args[i]])),
      });
      return (impls[name] ?? defaults[name])(...args);
    };
  }
  return fake;
}
