import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { IconButton } from "./IconButton";
import { PanelToggle } from "./PanelToggle";

it("is a pressed-state button that controls its panel", async () => {
  const onToggle = vi.fn();
  render(<PanelToggle side="left" open onToggle={onToggle} controls="vt-panel-left" />);
  const button = screen.getByRole("button", { name: "Toggle left panel" });
  expect(button).toHaveAttribute("aria-pressed", "true");
  expect(button).toHaveAttribute("aria-controls", "vt-panel-left");
  expect(button.querySelector("svg")).toBeInTheDocument();
  await userEvent.click(button);
  expect(onToggle).toHaveBeenCalledTimes(1);
});

it("accepts its own label and reports closed", () => {
  render(<PanelToggle side="right" open={false} onToggle={() => {}} label="Chat" />);
  expect(screen.getByRole("button", { name: "Chat" })).toHaveAttribute("aria-pressed", "false");
});

it("IconButton names itself from label and defaults to type=button", () => {
  render(
    <IconButton label="Settings" size="sm" disabled>
      <svg />
    </IconButton>,
  );
  const button = screen.getByRole("button", { name: "Settings" });
  expect(button).toHaveAttribute("title", "Settings");
  expect(button).toHaveAttribute("type", "button");
  expect(button).toHaveClass("vt-icon-button", "vt-icon-button-sm");
  expect(button).toBeDisabled();
});

it("IconButton keeps a custom title", () => {
  render(<IconButton label="Settings" title="Settings (⌘,)" />);
  expect(screen.getByRole("button", { name: "Settings" })).toHaveAttribute(
    "title",
    "Settings (⌘,)",
  );
});
