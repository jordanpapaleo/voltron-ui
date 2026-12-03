import { act, render, screen } from "@testing-library/react";
import { AppFrame, useFrameNarrow } from "./AppFrame";
import { Main } from "./Main";

function setWidth(width: number) {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  window.dispatchEvent(new Event("resize"));
}

function Probe() {
  return <span>{useFrameNarrow() ? "narrow" : "wide"}</span>;
}

beforeEach(() => setWidth(1440));

it("is a full-height column that clips its content", () => {
  const { container } = render(<AppFrame>x</AppFrame>);
  expect(container.firstElementChild).toHaveClass(
    "flex",
    "h-screen",
    "min-w-0",
    "flex-col",
    "overflow-hidden",
  );
});

it("is narrow only below collapseBelow", () => {
  render(
    <AppFrame collapseBelow={900}>
      <Probe />
    </AppFrame>,
  );
  expect(screen.getByText("wide")).toBeInTheDocument();
  act(() => setWidth(899));
  expect(screen.getByText("narrow")).toBeInTheDocument();
  act(() => setWidth(900));
  expect(screen.getByText("wide")).toBeInTheDocument();
});

it("is never narrow without collapseBelow, or outside a frame", () => {
  setWidth(300);
  render(
    <>
      <AppFrame>
        <Probe />
      </AppFrame>
      <Probe />
    </>,
  );
  expect(screen.getAllByText("wide")).toHaveLength(2);
});

it("Body is the clipped row between the toolbar and the window bottom", () => {
  render(
    <AppFrame>
      <AppFrame.Body className="extra">x</AppFrame.Body>
    </AppFrame>,
  );
  expect(screen.getByText("x")).toHaveClass(
    "flex",
    "min-h-0",
    "flex-1",
    "overflow-hidden",
    "extra",
  );
});

it("Main is the main landmark with one configurable scroll owner", () => {
  const { rerender } = render(<Main>m</Main>);
  expect(screen.getByRole("main")).toHaveClass(
    "flex",
    "min-w-0",
    "flex-1",
    "flex-col",
    "overflow-hidden",
  );
  rerender(<Main overflow="auto">m</Main>);
  expect(screen.getByRole("main")).toHaveClass("overflow-y-auto");
  expect(screen.getByRole("main")).not.toHaveClass("overflow-hidden");
});
