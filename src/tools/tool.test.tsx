import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Dock } from "../dock/Dock";
import { createDock } from "../dock/dock-store";
import { emptyDock } from "../dock/model";
import { type ToolDefinition, toolSettingsSections, toolsFor } from "./tool";

const echo = (id: string, label: string, extra: Partial<ToolDefinition> = {}): ToolDefinition => ({
  id,
  label,
  multiple: true,
  render: (tab, ctx) => (
    <Dock.Tab title={label}>
      <button type="button" onClick={() => ctx.setData({ saved: tab.id })}>
        save {label}
      </button>
      <span>data {JSON.stringify(tab.data ?? null)}</span>
    </Dock.Tab>
  ),
  ...extra,
});

describe("toolsFor", () => {
  const defs = [echo("terminal", "Terminal"), echo("chat", "Chat"), echo("files", "Files")];

  it("returns the tools a region allows, in the configured order", () => {
    expect(toolsFor("right", defs, { right: ["chat", "terminal"] }).map((t) => t.id)).toEqual([
      "chat",
      "terminal",
    ]);
  });

  it("allows nothing in an unconfigured region and ignores unknown ids", () => {
    expect(toolsFor("left", defs, { right: ["chat"] })).toEqual([]);
    expect(toolsFor("right", defs, { right: ["nope", "files"] }).map((t) => t.id)).toEqual([
      "files",
    ]);
  });
});

describe("Dock with tool definitions", () => {
  function setup(onClose = vi.fn()) {
    localStorage.clear();
    const dock = createDock({ storageKey: "tools", initial: emptyDock("main") });
    render(<Dock dock={dock} tools={[echo("terminal", "Terminal", { onClose })]} />);
    return { dock, onClose };
  }

  it("lets a tool render its own tabs without a render function on the Dock", async () => {
    setup();
    await userEvent.click(screen.getByRole("button", { name: "Add tool" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Terminal" }));
    expect(screen.getByRole("tab", { name: "Terminal" })).toBeInTheDocument();
    expect(screen.getByText("data null")).toBeInTheDocument();
  });

  it("lets a tool save state on its tab", async () => {
    const { dock } = setup();
    act(() => {
      dock.openTool({ id: "terminal", multiple: true });
    });
    await userEvent.click(screen.getByRole("button", { name: "save Terminal" }));
    const tab = dock.getState().groups.main.tabs[0];
    expect(tab.data).toEqual({ saved: tab.id });
    expect(screen.getByText(`data {"saved":"${tab.id}"}`)).toBeInTheDocument();
  });

  it("tells the tool when its tab is closed, from the × or by closing the group", async () => {
    const { dock, onClose } = setup();
    act(() => {
      dock.openTool({ id: "terminal", multiple: true });
      dock.openTool({ id: "terminal", multiple: true });
      dock.openTool({ id: "terminal", multiple: true });
    });
    const [first] = dock.getState().groups.main.tabs;
    await userEvent.click(screen.getAllByRole("button", { name: "Close Terminal" })[0]);
    expect(onClose).toHaveBeenCalledWith(expect.objectContaining({ id: first.id }));
    await userEvent.click(
      within(screen.getByRole("region")).getByRole("button", { name: "Split right" }),
    );
    const right = screen.getAllByRole("region")[1];
    await userEvent.click(within(right).getByRole("button", { name: "Close group" }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});

it("gives a tool its dock, so it can open other tools", async () => {
  localStorage.clear();
  const dock = createDock({ storageKey: "tools", initial: emptyDock("main") });
  const opener: ToolDefinition = {
    id: "opener",
    label: "Opener",
    render: (_tab, ctx) => (
      <Dock.Tab title="Opener">
        <button type="button" onClick={() => ctx.dock.openTool({ id: "terminal", multiple: true })}>
          open terminal
        </button>
      </Dock.Tab>
    ),
  };
  render(<Dock dock={dock} tools={[opener, echo("terminal", "Terminal")]} />);
  act(() => {
    dock.openTool({ id: "opener" });
  });
  await userEvent.click(screen.getByRole("button", { name: "open terminal" }));
  expect(dock.getState().groups.main.tabs.map((t) => t.tool)).toEqual(["opener", "terminal"]);
});

describe("confirmClose", () => {
  function setup(confirmClose: ToolDefinition["confirmClose"]) {
    localStorage.clear();
    const onClose = vi.fn();
    const dock = createDock({ storageKey: "tools", initial: emptyDock("main") });
    render(<Dock dock={dock} tools={[echo("files", "Files", { onClose, confirmClose })]} />);
    act(() => {
      dock.openTool({ id: "files", multiple: true });
    });
    return { dock, onClose };
  }

  it("keeps the tab when the tool says no", async () => {
    const confirmClose = vi.fn(() => false);
    const { dock, onClose } = setup(confirmClose);
    await userEvent.click(screen.getByRole("button", { name: "Close Files" }));
    expect(confirmClose).toHaveBeenCalledWith(expect.objectContaining({ tool: "files" }));
    expect(dock.getState().groups.main.tabs).toHaveLength(1);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("closes once an async answer says yes", async () => {
    let answer!: (ok: boolean) => void;
    const { dock, onClose } = setup(() => new Promise<boolean>((r) => (answer = r)));
    await userEvent.click(screen.getByRole("button", { name: "Close Files" }));
    expect(dock.getState().groups.main.tabs).toHaveLength(1);
    await act(async () => answer(true));
    expect(dock.getState().groups.main.tabs).toHaveLength(0);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("asks before closing a group, and keeps it on no", async () => {
    let ok = false;
    const { dock } = setup(async () => ok);
    act(() => {
      dock.openTool({ id: "files", multiple: true });
    });
    await userEvent.click(
      within(screen.getByRole("region")).getByRole("button", { name: "Split right" }),
    );
    const right = () => screen.getAllByRole("region")[1];
    await userEvent.click(within(right()).getByRole("button", { name: "Close group" }));
    await act(async () => {});
    expect(Object.keys(dock.getState().groups)).toHaveLength(2);
    ok = true;
    await userEvent.click(within(right()).getByRole("button", { name: "Close group" }));
    await vi.waitFor(() => expect(Object.keys(dock.getState().groups)).toHaveLength(1));
  });
});

describe("closing a group of tabs that ask", () => {
  function setupGroup(extra: Partial<ToolDefinition>) {
    localStorage.clear();
    const dock = createDock({ storageKey: "tools", initial: emptyDock("main") });
    render(
      <Dock dock={dock} tools={[echo("files", "Files", extra), echo("terminal", "Terminal")]} />,
    );
    act(() => {
      dock.openTool({ id: "files", multiple: true });
      dock.openTool({ id: "files", multiple: true });
      dock.openTool({ id: "files", multiple: true });
    });
    return dock;
  }
  const closeFirstGroup = () =>
    userEvent.click(
      within(screen.getAllByRole("region")[0]).getByRole("button", { name: "Close group" }),
    );

  it("asks a tool once for all its tabs (confirmCloseTabs)", async () => {
    const confirmCloseTabs = vi.fn(() => false);
    const confirmClose = vi.fn(() => true);
    const dock = setupGroup({ confirmCloseTabs, confirmClose });
    // The only window can't be closed; give it a neighbour first.
    act(() => {
      dock.openTool({ id: "terminal", multiple: true });
    });
    const files = dock.getState().groups.main.tabs.filter((t) => t.tool === "files");
    act(() => dock.splitTab(dock.getState().groups.main.tabs[3].id, "right"));
    await closeFirstGroup();
    expect(confirmCloseTabs).toHaveBeenCalledTimes(1);
    expect(confirmCloseTabs).toHaveBeenCalledWith(files);
    expect(confirmClose).not.toHaveBeenCalled();
    expect(dock.getState().groups.main.tabs).toHaveLength(3);
  });

  it("asks tab by tab otherwise, and stops at the first no", async () => {
    const answers = [Promise.resolve(false)];
    const confirmClose = vi.fn(() => answers.shift() ?? true);
    const dock = setupGroup({ confirmClose });
    act(() => {
      dock.openTool({ id: "terminal", multiple: true });
    });
    act(() => dock.splitTab(dock.getState().groups.main.tabs[3].id, "right"));
    await closeFirstGroup();
    await act(async () => {});
    expect(confirmClose).toHaveBeenCalledTimes(1);
    expect(dock.getState().groups.main.tabs).toHaveLength(3);
  });

  it("after an async yes, tabs opened meanwhile stay open", async () => {
    let answer!: (ok: boolean) => void;
    const dock = setupGroup({
      confirmCloseTabs: () => new Promise<boolean>((r) => (answer = r)),
    });
    act(() => {
      dock.openTool({ id: "terminal", multiple: true });
    });
    act(() => dock.splitTab(dock.getState().groups.main.tabs[3].id, "right"));
    await closeFirstGroup();
    let added = "";
    act(() => {
      added = dock.openTool({ id: "terminal", multiple: true }, { groupId: "main" });
    });
    await act(async () => answer(true));
    expect(dock.getState().groups.main.tabs.map((t) => t.id)).toEqual([added]);
  });
});

describe("toolSettingsSections", () => {
  const settings = (id: string, label: string) => ({
    id,
    label,
    render: () => <p>{label} settings</p>,
  });
  const defs = [
    echo("terminal", "Terminal", { settings: settings("terminal", "Terminal") }),
    echo("chat", "Chat", { settings: settings("models", "Models") }),
    echo("files", "Files"),
    echo("dev", "Dev server", { settings: settings("terminal", "Terminal") }),
    echo("notes", "Notes", { settings: settings("notes", "Notes") }),
  ];

  it("returns sections for the allowed tools only, in config order", () => {
    const sections = toolSettingsSections(defs, {
      right: ["chat", "files", "terminal"],
      left: ["dev"],
    });
    expect(sections.map((s) => s.id)).toEqual(["models", "terminal"]);
    expect(sections[0].label).toBe("Models");
    render(<div>{sections[0].render()}</div>);
    expect(screen.getByText("Models settings")).toBeInTheDocument();
  });

  it("without a config, every tool's section in definition order, each once", () => {
    expect(toolSettingsSections(defs).map((s) => s.id)).toEqual(["terminal", "models", "notes"]);
  });
});
