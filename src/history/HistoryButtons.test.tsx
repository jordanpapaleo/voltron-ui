import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HistoryButtons } from "./HistoryButtons";
import { createHistory } from "./history";

it("renders Back and Forward icon buttons with shortcut tooltips", () => {
  const h = createHistory<string>({ initial: "a" });
  render(<HistoryButtons history={h} />);
  const back = screen.getByRole("button", { name: "Back" });
  const forward = screen.getByRole("button", { name: "Forward" });
  expect(back).toHaveAttribute("title", "Back (⌘[)");
  expect(forward).toHaveAttribute("title", "Forward (⌘])");
  expect(back).toHaveClass("vt-icon-button");
  expect(back.querySelector("svg")).toBeInTheDocument();
});

it("disables each button at its end of history and steps when clicked", async () => {
  const h = createHistory<string>({ initial: "a" });
  render(<HistoryButtons history={h} />);
  const back = screen.getByRole("button", { name: "Back" });
  const forward = screen.getByRole("button", { name: "Forward" });
  expect(back).toBeDisabled();
  expect(forward).toBeDisabled();

  act(() => {
    h.push("b");
  });
  expect(back).toBeEnabled();
  expect(forward).toBeDisabled();

  await userEvent.click(back);
  expect(h.getState().current).toBe("a");
  expect(back).toBeDisabled();
  expect(forward).toBeEnabled();

  await userEvent.click(forward);
  expect(h.getState().current).toBe("b");
});
