import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SettingsButton } from "./SettingsButton";

it("is the one Settings button: an IconButton with a 20px gear", async () => {
  const onClick = vi.fn();
  render(<SettingsButton onClick={onClick} />);
  const button = screen.getByRole("button", { name: "Settings" });
  expect(button).toHaveClass("vt-icon-button");
  const svg = button.querySelector("svg");
  expect(svg).toHaveAttribute("width", "20");
  expect(svg).toHaveAttribute("height", "20");
  expect(svg).toHaveAttribute("aria-hidden", "true");
  await userEvent.click(button);
  expect(onClick).toHaveBeenCalledTimes(1);
});

it("takes a tooltip with the app's shortcut", () => {
  render(<SettingsButton onClick={() => {}} title="Settings (⌘,)" />);
  expect(screen.getByRole("button", { name: "Settings" })).toHaveAttribute(
    "title",
    "Settings (⌘,)",
  );
});
