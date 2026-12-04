import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { Dock } from "../dock/Dock";
import { createDock } from "../dock/dock-store";
import { stackLayout } from "../dock/model";
import { AppFrame } from "./AppFrame";
import { Main } from "./Main";
import { SidePanel } from "./SidePanel";

function setWidth(width: number) {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  window.dispatchEvent(new Event("resize"));
}

type Props = ComponentProps<typeof SidePanel>;

function renderPanel(props: Partial<Props> = {}) {
  const onResize = vi.fn();
  const all: Props = {
    side: "left",
    open: true,
    width: 264,
    bounds: { min: 200, max: 420 },
    onResize,
    children: <nav aria-label="Content">content</nav>,
    ...props,
  };
  const view = render(
    <AppFrame>
      <AppFrame.Body>
        <SidePanel {...all} />
        <Main>main</Main>
      </AppFrame.Body>
    </AppFrame>,
  );
  return { ...view, onResize, props: all };
}

beforeEach(() => setWidth(1440));

it("renders open content at its width, with the divider on the inner edge", () => {
  renderPanel();
  const wrapper = document.getElementById("vt-panel-left");
  expect(wrapper).toHaveStyle({ width: "264px" });
  expect(wrapper).toHaveClass("min-h-0", "shrink-0");
  expect(wrapper).toContainElement(screen.getByRole("navigation", { name: "Content" }));
  const separator = screen.getByRole("separator", { name: "Resize left panel" });
  expect(wrapper?.nextElementSibling).toBe(separator);
});

it("puts a right panel's divider before it and mirrors arrow keys", async () => {
  const { onResize } = renderPanel({ side: "right", width: 500, bounds: { min: 360, max: 820 } });
  const wrapper = document.getElementById("vt-panel-right");
  const separator = screen.getByRole("separator", { name: "Resize right panel" });
  expect(wrapper?.previousElementSibling).toBe(separator);
  separator.focus();
  await userEvent.keyboard("{ArrowRight}");
  expect(onResize).toHaveBeenCalledWith(490);
});

it("uses the given id and label", () => {
  renderPanel({ id: "nav", label: "Resize navigation" });
  expect(document.getElementById("nav")).toBeInTheDocument();
  expect(screen.getByRole("separator", { name: "Resize navigation" })).toBeInTheDocument();
});

it("shows the collapsed slot when closed, or nothing without one", () => {
  const { rerender, props } = renderPanel({ open: false, collapsed: <nav aria-label="Rail" /> });
  expect(screen.getByRole("navigation", { name: "Rail" })).toBeInTheDocument();
  expect(screen.queryByText("content")).not.toBeInTheDocument();
  expect(screen.queryByRole("separator")).not.toBeInTheDocument();
  rerender(
    <AppFrame>
      <SidePanel {...props} collapsed={undefined} />
    </AppFrame>,
  );
  expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
  expect(document.getElementById("vt-panel-left")).not.toBeInTheDocument();
});

it("never closes itself in a narrow window: an open panel stays open, with no rail", () => {
  renderPanel({ collapsed: <nav aria-label="Rail" /> });
  act(() => setWidth(500));
  expect(screen.getByText("content")).toBeVisible();
  expect(screen.getByRole("separator", { name: "Resize left panel" })).toBeInTheDocument();
  expect(screen.queryByRole("navigation", { name: "Rail" })).not.toBeInTheDocument();
});

it("keeps an open right panel open in a narrow window", () => {
  renderPanel({ side: "right" });
  act(() => setWidth(500));
  expect(document.getElementById("vt-panel-right")).toBeVisible();
});

it("shows the rail only while the panel is closed", () => {
  const { rerender, props } = renderPanel({ collapsed: <nav aria-label="Rail" /> });
  expect(screen.queryByRole("navigation", { name: "Rail" })).not.toBeInTheDocument();
  const frame = (open: boolean) => (
    <AppFrame>
      <AppFrame.Body>
        <SidePanel {...props} open={open} />
        <Main>main</Main>
      </AppFrame.Body>
    </AppFrame>
  );
  rerender(frame(false));
  expect(screen.getByRole("navigation", { name: "Rail" })).toBeInTheDocument();
  act(() => setWidth(500));
  expect(screen.getByRole("navigation", { name: "Rail" })).toBeInTheDocument();
  rerender(frame(true));
  expect(screen.queryByRole("navigation", { name: "Rail" })).not.toBeInTheDocument();
});

it("has no divider when its width is fixed", () => {
  renderPanel({ bounds: { min: 400, max: 400 } });
  expect(screen.queryByRole("separator")).not.toBeInTheDocument();
});

it("previews a drag locally and reports the width once on release", () => {
  const { onResize } = renderPanel();
  const separator = screen.getByRole("separator");
  separator.setPointerCapture = vi.fn();
  separator.releasePointerCapture = vi.fn();
  fireEvent.pointerDown(separator, { button: 0, clientX: 100, pointerId: 1 });
  fireEvent.pointerMove(separator, { clientX: 136, pointerId: 1 });
  expect(document.getElementById("vt-panel-left")).toHaveStyle({ width: "300px" });
  expect(onResize).not.toHaveBeenCalled();
  fireEvent.pointerUp(separator, { pointerId: 1 });
  expect(onResize).toHaveBeenCalledTimes(1);
  expect(onResize).toHaveBeenCalledWith(300);
});

it("keepMounted hides the closed panel without unmounting its content", () => {
  const { rerender, props } = renderPanel({
    keepMounted: true,
    children: <textarea aria-label="Tool" />,
  });
  const tool = screen.getByRole("textbox", { name: "Tool" });
  const frame = (p: Partial<Props>) => (
    <AppFrame>
      <AppFrame.Body>
        <SidePanel {...props} {...p} />
        <Main>main</Main>
      </AppFrame.Body>
    </AppFrame>
  );
  rerender(frame({ open: false }));
  expect(document.getElementById("vt-panel-left")).not.toBeVisible();
  expect(screen.queryByRole("separator")).not.toBeInTheDocument();
  rerender(frame({ open: true }));
  expect(screen.getByRole("textbox", { name: "Tool" })).toBe(tool);
  expect(document.getElementById("vt-panel-left")).toBeVisible();
});

it("has no fixed maximum: it can grow until the main area would drop below 320px", () => {
  renderPanel({ bounds: { min: 200, max: Number.POSITIVE_INFINITY } });
  expect(screen.getByRole("separator", { name: "Resize left panel" })).toHaveAttribute(
    "aria-valuemax",
    String(1440 - 320),
  );
});

it("leaves room for the other side panel when working out its maximum", () => {
  render(
    <AppFrame>
      <AppFrame.Body>
        <SidePanel
          side="left"
          open
          width={264}
          bounds={{ min: 200, max: Number.POSITIVE_INFINITY }}
          onResize={() => {}}
        >
          left
        </SidePanel>
        <Main>main</Main>
        <SidePanel
          side="right"
          open
          width={500}
          bounds={{ min: 360, max: Number.POSITIVE_INFINITY }}
          onResize={() => {}}
        >
          right
        </SidePanel>
      </AppFrame.Body>
    </AppFrame>,
  );
  expect(screen.getByRole("separator", { name: "Resize left panel" })).toHaveAttribute(
    "aria-valuemax",
    String(1440 - 320 - 500 - 4),
  );
  expect(screen.getByRole("separator", { name: "Resize right panel" })).toHaveAttribute(
    "aria-valuemax",
    String(1440 - 320 - 264 - 4),
  );
});

it("settles when both side panels want more room than the window has", () => {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 900 });
  render(
    <AppFrame>
      <AppFrame.Body>
        <SidePanel
          side="left"
          open
          width={300}
          bounds={{ min: 200, max: Number.POSITIVE_INFINITY }}
          onResize={() => {}}
        >
          left
        </SidePanel>
        <Main>main</Main>
        <SidePanel
          side="right"
          open
          width={500}
          bounds={{ min: 360, max: Number.POSITIVE_INFINITY }}
          onResize={() => {}}
        >
          right
        </SidePanel>
      </AppFrame.Body>
    </AppFrame>,
  );
  const left = Number.parseFloat(document.getElementById("vt-panel-left")?.style.width ?? "");
  const right = Number.parseFloat(document.getElementById("vt-panel-right")?.style.width ?? "");
  expect(left + right + 8).toBeLessThanOrEqual(900 - 320 + 200);
  expect(left).toBeGreaterThanOrEqual(200);
  expect(right).toBeGreaterThanOrEqual(360);
});

describe("footer", () => {
  it("renders a fixed row below the content, inside the panel", () => {
    renderPanel({ footer: <button type="button">Settings</button> });
    const wrapper = document.getElementById("vt-panel-left") as HTMLElement;
    const content = screen.getByRole("navigation", { name: "Content" });
    const footer = screen
      .getByRole("button", { name: "Settings" })
      .closest("[data-vt-panel-footer]") as HTMLElement;
    expect(wrapper).toContainElement(footer);
    expect(footer).toHaveClass("vt-border", "border-t", "shrink-0");
    expect(content.compareDocumentPosition(footer)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(footer.contains(content)).toBe(false);
    // The content takes the rest of the height.
    expect(content.parentElement).toHaveClass("min-h-0", "flex-1");
    expect(wrapper).toHaveClass("flex", "flex-col");
  });

  it("renders no footer row without one", () => {
    renderPanel();
    expect(document.querySelector("[data-vt-panel-footer]")).not.toBeInTheDocument();
  });

  it("is hidden with the panel while closed (the rail shows instead)", () => {
    renderPanel({
      open: false,
      collapsed: <nav aria-label="Rail" />,
      footer: <button type="button">Settings</button>,
    });
    expect(screen.queryByRole("button", { name: "Settings" })).not.toBeInTheDocument();
  });

  it("stays below a Dock when every unlocked window is closed", async () => {
    localStorage.clear();
    const header = { id: "header", tool: "header" };
    const dock = createDock({
      storageKey: "panel-footer-dock",
      initial: stackLayout([header, { id: "apps", tool: "apps" }, { id: "notes", tool: "notes" }]),
      locked: [header],
    });
    const tools = [
      { id: "header", label: "Header", locked: true as const },
      { id: "apps", label: "Apps" },
      { id: "notes", label: "Notes" },
    ];
    renderPanel({
      children: (
        <Dock dock={dock} tools={tools} compact>
          {(tab) => (
            <Dock.Tab title={tools.find((t) => t.id === tab.tool)?.label ?? ""}>x</Dock.Tab>
          )}
        </Dock>
      ),
      footer: <button type="button">Settings</button>,
    });
    for (const name of ["Apps", "Notes"]) {
      const region = screen.getByRole("region", { name });
      await userEvent.click(within(region).getByRole("button", { name: `Close ${name}` }));
    }
    expect(screen.queryByRole("region", { name: "Notes" })).not.toBeInTheDocument();
    const settings = screen.getByRole("button", { name: "Settings" });
    expect(settings.closest("[data-vt-dock-group]")).toBeNull();
    expect(settings.closest("[data-vt-panel-footer]")).toBeInTheDocument();
  });
});
