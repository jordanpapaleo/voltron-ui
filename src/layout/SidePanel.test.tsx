import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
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
    <AppFrame collapseBelow={900}>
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

it("collapses to its rail when the window is narrow, so navigation stays reachable", () => {
  renderPanel({ collapsed: <nav aria-label="Rail" /> });
  act(() => setWidth(899));
  expect(screen.getByRole("navigation", { name: "Rail" })).toBeInTheDocument();
  expect(screen.queryByText("content")).not.toBeInTheDocument();
  expect(screen.queryByRole("separator")).not.toBeInTheDocument();
});

it("hides entirely when narrow if it has no rail", () => {
  renderPanel({ side: "right" });
  act(() => setWidth(899));
  expect(document.getElementById("vt-panel-right")).not.toBeInTheDocument();
  expect(screen.queryByRole("separator")).not.toBeInTheDocument();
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

it("keeps the main content mounted across narrow and back, and restores the panel", () => {
  renderPanel({ width: 333 });
  const main = screen.getByRole("main");
  act(() => setWidth(899));
  expect(document.getElementById("vt-panel-left")).not.toBeInTheDocument();
  expect(screen.getByRole("main")).toBe(main);
  act(() => setWidth(1200));
  expect(screen.getByRole("main")).toBe(main);
  expect(document.getElementById("vt-panel-left")).toHaveStyle({ width: "333px" });
});

it("keepMounted hides the closed or narrow panel without unmounting its content", () => {
  const { rerender, props } = renderPanel({
    keepMounted: true,
    children: <textarea aria-label="Tool" />,
  });
  const tool = screen.getByRole("textbox", { name: "Tool" });
  const frame = (p: Partial<Props>) => (
    <AppFrame collapseBelow={900}>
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
  act(() => setWidth(899));
  expect(document.getElementById("vt-panel-left")).not.toBeVisible();
  act(() => setWidth(1200));
  expect(screen.getByRole("textbox", { name: "Tool" })).toBe(tool);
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
    <AppFrame collapseBelow={900}>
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
    <AppFrame collapseBelow={800}>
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
