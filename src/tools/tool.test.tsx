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
