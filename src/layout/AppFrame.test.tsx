import { render, screen } from "@testing-library/react";
import * as frame from "./AppFrame";
import { AppFrame } from "./AppFrame";
import { Main } from "./Main";

function setWidth(width: number) {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  window.dispatchEvent(new Event("resize"));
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

it("no longer offers a narrow mode: side panels never hide themselves", () => {
  expect("useFrameNarrow" in frame).toBe(false);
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
