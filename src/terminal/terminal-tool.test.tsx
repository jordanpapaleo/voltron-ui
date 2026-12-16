import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Dock } from "../dock/Dock";
import { createDock } from "../dock/dock-store";
import { emptyDock } from "../dock/model";
import type { TerminalBackend } from "./backend";
import { TERMINAL_SETTINGS_KEY } from "./settings";
import { terminalTool } from "./terminal-tool";

const { terms, FakeTerminal } = vi.hoisted(() => {
  const terms: {
    writes: string[];
    onDataCb: (d: string) => void;
    disposed: boolean;
    options: Record<string, unknown>;
  }[] = [];
  class FakeTerminal {
    writes: string[] = [];
    onDataCb: (d: string) => void = () => {};
    disposed = false;
    cols = 80;
    rows = 24;
    options: Record<string, unknown>;
    constructor(options: Record<string, unknown> = {}) {
      this.options = { ...options };
      terms.push(this);
    }
    loadAddon() {}
    open() {}
    write(d: string) {
      this.writes.push(d);
    }
    onData(cb: (d: string) => void) {
      this.onDataCb = cb;
      return { dispose() {} };
    }
    dispose() {
      this.disposed = true;
    }
  }
  return { terms, FakeTerminal };
});
vi.mock("@xterm/xterm", () => ({ Terminal: FakeTerminal }));
vi.mock("@xterm/addon-fit", () => ({
  FitAddon: class {
    fit() {}
  },
}));
vi.mock("@xterm/xterm/css/xterm.css", () => ({}));

function fakeBackend() {
  const outputs = new Map<string, (d: string, start?: number) => void>();
  let exit: (id: string, code: number | null) => void = () => {};
  let next = 0;
  const live = new Set<string>();
  const backend: TerminalBackend & {
    emit(id: string, d: string, start?: number): void;
    end(id: string): void;
  } = {
    open: vi.fn(async () => {
      const id = `s${++next}`;
      live.add(id);
      return { id, title: "zsh" };
    }),
    write: vi.fn(async () => {}),
    resize: vi.fn(async () => {}),
    close: vi.fn(async (id: string) => {
      live.delete(id);
    }),
    buffer: vi.fn(async (id: string) => ({ data: id === "s1" ? "earlier output" : "" })),
    exists: vi.fn(async (id: string) => live.has(id)),
    onOutput: (id, cb) => {
      outputs.set(id, cb);
      return () => outputs.delete(id);
    },
    onExit: (cb) => {
      exit = cb;
      return () => {};
    },
    emit: (id, d, start) => outputs.get(id)?.(d, start),
    end: (id) => exit(id, 0),
  };
  return backend;
}

beforeEach(() => {
  terms.length = 0;
  localStorage.clear();
  document.documentElement.removeAttribute("style");
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

function setup(backend = fakeBackend()) {
  const dock = createDock({ storageKey: "term", initial: emptyDock("main") });
  const tool = terminalTool({ backend, scope: "app", cwd: "/work" });
  const view = render(<Dock dock={dock} tools={[tool]} />);
  return { dock, backend, tool, ...view };
}

it("is a multi-instance tool named Terminal", () => {
  const tool = terminalTool({ backend: fakeBackend(), scope: "app" });
  expect(tool).toMatchObject({ id: "terminal", label: "Terminal", multiple: true });
});

it("opens a shell session for a new tab, remembers it, and streams both ways", async () => {
  const { dock, backend } = setup();
  await userEvent.click(screen.getByRole("button", { name: "Add tool" }));
  await userEvent.click(screen.getByRole("menuitem", { name: "Terminal" }));
  await waitFor(() => expect(backend.open).toHaveBeenCalledWith({ scope: "app", cwd: "/work" }));
  await waitFor(() =>
    expect(dock.getState().groups.main.tabs[0].data).toEqual({ sessionId: "s1", title: "zsh" }),
  );
  expect(screen.getByRole("tab", { name: "zsh" })).toBeInTheDocument();
  await waitFor(() => expect(terms.at(-1)?.writes).toContain("earlier output"));
  act(() => backend.emit("s1", "live!"));
  expect(terms.at(-1)?.writes).toContain("live!");
  act(() => terms.at(-1)?.onDataCb("ls\r"));
  expect(backend.write).toHaveBeenCalledWith("s1", "ls\r");
});

it("each new tab gets its own session", async () => {
  const { dock, backend } = setup();
  act(() => {
    dock.openTool({ id: "terminal", multiple: true });
    dock.openTool({ id: "terminal", multiple: true });
  });
  await waitFor(() => expect(backend.open).toHaveBeenCalledTimes(2));
});

it("reattaches to a live session after a remount instead of opening another", async () => {
  const backend = fakeBackend();
  const first = setup(backend);
  act(() => {
    first.dock.openTool({ id: "terminal", multiple: true });
  });
  await waitFor(() => expect(backend.open).toHaveBeenCalledTimes(1));
  first.unmount();
  const again = createDock({ storageKey: "term", initial: emptyDock("main") });
  render(<Dock dock={again} tools={[terminalTool({ backend, scope: "app" })]} />);
  await waitFor(() => expect(backend.exists).toHaveBeenCalledWith("s1", "app"));
  expect(backend.open).toHaveBeenCalledTimes(1);
});

it("starts a fresh shell when the saved session is gone (app restarted)", async () => {
  const backend = fakeBackend();
  localStorage.setItem(
    "term",
    JSON.stringify({
      layout: { root: { type: "pane", id: "main" }, activeId: "main", maximizedId: null },
      groups: {
        main: {
          tabs: [{ id: "t1", tool: "terminal", data: { sessionId: "old" } }],
          activeTabId: "t1",
        },
      },
    }),
  );
  const dock = createDock({ storageKey: "term", initial: emptyDock("main") });
  render(<Dock dock={dock} tools={[terminalTool({ backend, scope: "app" })]} />);
  await waitFor(() => expect(backend.open).toHaveBeenCalledTimes(1));
  await waitFor(() =>
    expect(dock.getState().groups.main.tabs[0].data).toMatchObject({ sessionId: "s1" }),
  );
});

it("says when the shell exits and can restart it", async () => {
  const { dock, backend } = setup();
  act(() => {
    dock.openTool({ id: "terminal", multiple: true });
  });
  await waitFor(() =>
    expect(dock.getState().groups.main.tabs[0].data).toMatchObject({ sessionId: "s1" }),
  );
  act(() => backend.end("s1"));
  expect(await screen.findByText("Process exited")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Restart" }));
  await waitFor(() =>
    expect(dock.getState().groups.main.tabs[0].data).toMatchObject({ sessionId: "s2" }),
  );
  expect(screen.queryByText("Process exited")).not.toBeInTheDocument();
});

it("closing the tab ends its session", async () => {
  const { dock, backend } = setup();
  act(() => {
    dock.openTool({ id: "terminal", multiple: true });
  });
  await waitFor(() =>
    expect(dock.getState().groups.main.tabs[0].data).toMatchObject({ sessionId: "s1" }),
  );
  await userEvent.click(screen.getByRole("button", { name: "Close zsh" }));
  expect(backend.close).toHaveBeenCalledWith("s1");
});

it("can run a command instead of a shell, titled after the command", async () => {
  const { dock, backend } = setup();
  act(() => {
    dock.openTool({ id: "terminal", multiple: true }, { data: { command: "npm run dev" } });
  });
  await waitFor(() =>
    expect(backend.open).toHaveBeenCalledWith({
      scope: "app",
      cwd: "/work",
      command: "npm run dev",
    }),
  );
});

it("can be a fixed-command tool with its own id (e.g. a dev server), single-instance", async () => {
  const backend = fakeBackend();
  const dev = terminalTool({
    backend,
    scope: "w1",
    cwd: "/code",
    id: "dev",
    label: "Dev server",
    command: "npm run dev",
    multiple: false,
  });
  expect(dev).toMatchObject({ id: "dev", label: "Dev server", multiple: false });
  const dock = createDock({ storageKey: "dev", initial: emptyDock("main") });
  render(<Dock dock={dock} tools={[dev]} />);
  act(() => {
    dock.openTool(dev);
  });
  await waitFor(() =>
    expect(backend.open).toHaveBeenCalledWith({
      scope: "w1",
      cwd: "/code",
      command: "npm run dev",
    }),
  );
  expect(screen.getByRole("tab", { name: "zsh" })).toBeInTheDocument();
});

describe("Terminal settings", () => {
  it("is the tool's Settings section", () => {
    const tool = terminalTool({ backend: fakeBackend(), scope: "app" });
    expect(tool.settings).toMatchObject({ id: "terminal", label: "Terminal" });
  });

  it("font and text size apply as CSS variables and persist", async () => {
    const tool = terminalTool({ backend: fakeBackend(), scope: "app" });
    const view = render(<div>{tool.settings?.render()}</div>);
    const root = document.documentElement.style;
    fireEvent.change(screen.getByRole("slider", { name: "Text size" }), {
      target: { value: "15" },
    });
    expect(root.getPropertyValue("--terminal-font-size")).toBe("15px");
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Font" }), "Menlo");
    expect(root.getPropertyValue("--font-mono")).toBe(`"Menlo", ui-monospace, monospace`);
    expect(JSON.parse(localStorage.getItem(TERMINAL_SETTINGS_KEY) ?? "{}")).toEqual({
      font: "Menlo",
      fontSize: 15,
    });
    // Reopening Settings shows the saved choice; Default font clears it.
    view.unmount();
    render(<div>{tool.settings?.render()}</div>);
    expect(screen.getByRole("slider", { name: "Text size" })).toHaveValue("15");
    expect(screen.getByRole("combobox", { name: "Font" })).toHaveValue("Menlo");
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Font" }), "");
    expect(root.getPropertyValue("--font-mono")).toBe("");
  });

  it("saved settings apply when the tool is created, before a terminal opens", () => {
    localStorage.setItem(TERMINAL_SETTINGS_KEY, JSON.stringify({ font: "SF Mono", fontSize: 11 }));
    terminalTool({ backend: fakeBackend(), scope: "app" });
    const root = document.documentElement.style;
    expect(root.getPropertyValue("--terminal-font-size")).toBe("11px");
    expect(root.getPropertyValue("--font-mono")).toBe(`"SF Mono", ui-monospace, monospace`);
  });

  it("nothing saved leaves the app's own variables alone", () => {
    document.documentElement.style.setProperty("--terminal-font-size", "14px");
    terminalTool({ backend: fakeBackend(), scope: "app" });
    expect(document.documentElement.style.getPropertyValue("--terminal-font-size")).toBe("14px");
  });

  it("open terminals pick up a change", async () => {
    const { dock, tool } = setup();
    act(() => {
      dock.openTool({ id: "terminal", multiple: true });
    });
    await waitFor(() => expect(terms).toHaveLength(1));
    render(<div>{tool.settings?.render()}</div>);
    fireEvent.change(screen.getByRole("slider", { name: "Text size" }), {
      target: { value: "17" },
    });
    expect(terms[0].options.fontSize).toBe(17);
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Font" }), "Menlo");
    expect(terms[0].options.fontFamily).toBe(`"Menlo", ui-monospace, monospace`);
  });
});

describe("restoring and failing to start", () => {
  function restore(
    backend: ReturnType<typeof fakeBackend>,
    data: Record<string, unknown>,
    options: Partial<Parameters<typeof terminalTool>[0]> = {},
  ) {
    localStorage.setItem(
      "term",
      JSON.stringify({
        layout: { root: { type: "pane", id: "main" }, activeId: "main", maximizedId: null },
        groups: { main: { tabs: [{ id: "t1", tool: "terminal", data }], activeTabId: "t1" } },
      }),
    );
    const dock = createDock({ storageKey: "term", initial: emptyDock("main") });
    render(<Dock dock={dock} tools={[terminalTool({ backend, scope: "app", ...options })]} />);
    return dock;
  }

  it("restored command tab with a missing session does not call backend.open until Restart", async () => {
    const backend = fakeBackend();
    const dock = restore(backend, { sessionId: "old", command: "rm -rf build && make" });
    expect(await screen.findByText("Session ended")).toBeInTheDocument();
    expect(backend.exists).toHaveBeenCalledWith("old", "app");
    expect(backend.open).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Restart" }));
    await waitFor(() =>
      expect(backend.open).toHaveBeenCalledWith({ scope: "app", command: "rm -rf build && make" }),
    );
    await waitFor(() =>
      expect(dock.getState().groups.main.tabs[0].data).toMatchObject({
        sessionId: "s1",
        command: "rm -rf build && make",
      }),
    );
    expect(screen.queryByText("Session ended")).not.toBeInTheDocument();
  });

  it("restored shell tab with a missing session opens a fresh shell", async () => {
    const backend = fakeBackend();
    restore(backend, { sessionId: "old" });
    await waitFor(() => expect(backend.open).toHaveBeenCalledWith({ scope: "app" }));
    expect(screen.queryByText("Session ended")).not.toBeInTheDocument();
  });

  it("a restored tab of a fixed-command tool waits for Restart unless it auto-starts", async () => {
    const backend = fakeBackend();
    restore(backend, { sessionId: "old" }, { command: "npm run dev" });
    expect(await screen.findByText("Session ended")).toBeInTheDocument();
    expect(backend.open).not.toHaveBeenCalled();
  });

  it("an autoStart service restarts on restore", async () => {
    const backend = fakeBackend();
    restore(backend, { sessionId: "old" }, { command: "npm run dev", autoStart: true });
    await waitFor(() =>
      expect(backend.open).toHaveBeenCalledWith({ scope: "app", command: "npm run dev" }),
    );
  });

  it("open rejection shows the reason and calls onError once", async () => {
    const backend = fakeBackend();
    const failure = new Error("No such directory: /gone");
    backend.open = vi.fn(() => Promise.reject(failure));
    const onError = vi.fn();
    const dock = createDock({ storageKey: "term", initial: emptyDock("main") });
    render(
      <Dock dock={dock} tools={[terminalTool({ backend, scope: "app", cwd: "/gone", onError })]} />,
    );
    act(() => {
      dock.openTool({ id: "terminal", multiple: true });
    });
    expect(await screen.findByText("Couldn't start: No such directory: /gone")).toBeInTheDocument();
    expect(screen.queryByText("Process exited")).not.toBeInTheDocument();
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith("Couldn't start the terminal", failure);
    expect(screen.getByRole("button", { name: "Restart" })).toBeInTheDocument();
  });

  it("unmounted before rejection calls nothing", async () => {
    const backend = fakeBackend();
    let reject: (e: Error) => void = () => {};
    backend.open = vi.fn(
      () =>
        new Promise<{ id: string }>((_, r) => {
          reject = r;
        }),
    );
    const onError = vi.fn();
    const dock = createDock({ storageKey: "term", initial: emptyDock("main") });
    const view = render(
      <Dock dock={dock} tools={[terminalTool({ backend, scope: "app", onError })]} />,
    );
    act(() => {
      dock.openTool({ id: "terminal", multiple: true });
    });
    await waitFor(() => expect(backend.open).toHaveBeenCalled());
    view.unmount();
    await act(async () => reject(new Error("late")));
    expect(onError).not.toHaveBeenCalled();
  });
});

describe("reattaching", () => {
  it("output arriving between subscribe and snapshot is written once", async () => {
    const backend = fakeBackend();
    let snapshot: (s: { data: string; end?: number }) => void = () => {};
    backend.buffer = vi.fn(
      () =>
        new Promise<{ data: string; end?: number }>((r) => {
          snapshot = r;
        }),
    );
    const { dock } = setup(backend);
    act(() => {
      dock.openTool({ id: "terminal", multiple: true });
    });
    await waitFor(() => expect(backend.buffer).toHaveBeenCalled());
    const term = terms.at(-1);
    // Live output while the snapshot is being taken: "é" is two bytes.
    act(() => backend.emit("s1", "é1", 0));
    act(() => backend.emit("s1", "2", 3));
    await act(async () => snapshot({ data: "é12", end: 4 }));
    act(() => backend.emit("s1", "3", 4));
    expect(term?.writes).toEqual(["é12", "3"]);
  });

  it("a chunk straddling the snapshot's end writes only the new part", async () => {
    const backend = fakeBackend();
    let snapshot: (s: { data: string; end?: number }) => void = () => {};
    backend.buffer = vi.fn(
      () =>
        new Promise<{ data: string; end?: number }>((r) => {
          snapshot = r;
        }),
    );
    const { dock } = setup(backend);
    act(() => {
      dock.openTool({ id: "terminal", multiple: true });
    });
    await waitFor(() => expect(backend.buffer).toHaveBeenCalled());
    act(() => backend.emit("s1", "abcdef", 0));
    await act(async () => snapshot({ data: "abc", end: 3 }));
    expect(terms.at(-1)?.writes).toEqual(["abc", "def"]);
  });

  it("without offsets, held output is written after the snapshot as before", async () => {
    const backend = fakeBackend();
    let snapshot: (s: { data: string; end?: number }) => void = () => {};
    backend.buffer = vi.fn(
      () =>
        new Promise<{ data: string; end?: number }>((r) => {
          snapshot = r;
        }),
    );
    const { dock } = setup(backend);
    act(() => {
      dock.openTool({ id: "terminal", multiple: true });
    });
    await waitFor(() => expect(backend.buffer).toHaveBeenCalled());
    act(() => backend.emit("s1", "live"));
    await act(async () => snapshot({ data: "old" }));
    expect(terms.at(-1)?.writes).toEqual(["old", "live"]);
  });
});

describe("restored command tabs never run by themselves", () => {
  function restoreTab(data: Record<string, unknown>, options = {}) {
    const backend = fakeBackend();
    localStorage.setItem(
      "term",
      JSON.stringify({
        layout: { root: { type: "pane", id: "main" }, activeId: "main", maximizedId: null },
        groups: { main: { tabs: [{ id: "t1", tool: "terminal", data }], activeTabId: "t1" } },
      }),
    );
    const dock = createDock({ storageKey: "term", initial: emptyDock("main") });
    render(<Dock dock={dock} tools={[terminalTool({ backend, scope: "app", ...options })]} />);
    return backend;
  }

  it("a tab saved by 2.0.0 ({command, sessionId}, session gone) waits for Restart", async () => {
    const backend = restoreTab({ command: "make deploy", sessionId: "old", title: "make deploy" });
    expect(await screen.findByText("Session ended")).toBeInTheDocument();
    expect(backend.open).not.toHaveBeenCalled();
  });

  it("a restored command tab with no session id waits for Restart", async () => {
    // Its start failed, or the app quit while it was starting.
    const backend = restoreTab({ command: "make deploy" });
    expect(await screen.findByText("Session ended")).toBeInTheDocument();
    expect(backend.open).not.toHaveBeenCalled();
  });

  it("a restored fixed-command tab with no session waits too, unless autoStart", async () => {
    const waiting = restoreTab({}, { command: "npm run dev" });
    expect(await screen.findByText("Session ended")).toBeInTheDocument();
    expect(waiting.open).not.toHaveBeenCalled();
  });

  it("a restored autoStart service with no session starts", async () => {
    const backend = restoreTab({}, { command: "npm run dev", autoStart: true });
    await waitFor(() =>
      expect(backend.open).toHaveBeenCalledWith({ scope: "app", command: "npm run dev" }),
    );
  });

  it("a new command tab runs at once", async () => {
    const { dock, backend } = setup();
    act(() => {
      dock.openTool({ id: "terminal", multiple: true }, { data: { command: "make" } });
    });
    await waitFor(() =>
      expect(backend.open).toHaveBeenCalledWith({ scope: "app", cwd: "/work", command: "make" }),
    );
  });
});

it("pads the terminal outside the element xterm fits, so the last line clears the edge", async () => {
  const { container } = setup();
  await userEvent.click(screen.getByRole("button", { name: "Add tool" }));
  await userEvent.click(screen.getByRole("menuitem", { name: "Terminal" }));
  await waitFor(() => expect(container.querySelector(".vt-terminal")).not.toBeNull());
  const host = container.querySelector(".vt-terminal") as HTMLElement;
  // FitAddon measures the host's full height, padding included.
  expect(host.className).not.toMatch(/\bp[xyb]?-/);
  expect(host.parentElement?.className).toMatch(/\bpb-3\b/);
});
