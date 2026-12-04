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
  const outputs = new Map<string, (d: string) => void>();
  let exit: (id: string, code: number | null) => void = () => {};
  let next = 0;
  const live = new Set<string>();
  const backend: TerminalBackend & { emit(id: string, d: string): void; end(id: string): void } = {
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
    buffer: vi.fn(async (id: string) => (id === "s1" ? "earlier output" : "")),
    exists: vi.fn(async (id: string) => live.has(id)),
    onOutput: (id, cb) => {
      outputs.set(id, cb);
      return () => outputs.delete(id);
    },
    onExit: (cb) => {
      exit = cb;
      return () => {};
    },
    emit: (id, d) => outputs.get(id)?.(d),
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
