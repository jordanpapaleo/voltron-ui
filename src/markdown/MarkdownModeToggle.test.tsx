import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MarkdownModeToggle } from "./MarkdownModeToggle";

describe("MarkdownModeToggle", () => {
  it("is an 'Editor mode' group of Rich text and Markdown, the current one pressed", () => {
    render(<MarkdownModeToggle mode="rendered" onModeChange={() => {}} />);
    const group = screen.getByRole("group", { name: "Editor mode" });
    const rich = screen.getByRole("button", { name: "Rich text" });
    const source = screen.getByRole("button", { name: "Markdown" });
    expect(group).toContainElement(rich);
    expect(rich).toHaveAttribute("aria-pressed", "true");
    expect(source).toHaveAttribute("aria-pressed", "false");
    expect(rich).toHaveAttribute("title", "Rich text");
    expect(source).toHaveAttribute("title", "Switch to Markdown");
  });

  it("asks for the other mode, and ignores a click on the current one", () => {
    const onModeChange = vi.fn();
    const { rerender } = render(<MarkdownModeToggle mode="rendered" onModeChange={onModeChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Rich text" }));
    expect(onModeChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Markdown" }));
    expect(onModeChange).toHaveBeenLastCalledWith("source");

    rerender(<MarkdownModeToggle mode="source" onModeChange={onModeChange} />);
    expect(screen.getByRole("button", { name: "Markdown" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("button", { name: "Rich text" })).toHaveAttribute(
      "title",
      "Switch to editor",
    );
    fireEvent.click(screen.getByRole("button", { name: "Rich text" }));
    expect(onModeChange).toHaveBeenLastCalledWith("rendered");
    expect(onModeChange).toHaveBeenCalledTimes(2);
  });

  it("draws an icon in each segment", () => {
    render(<MarkdownModeToggle mode="source" onModeChange={() => {}} />);
    for (const name of ["Rich text", "Markdown"]) {
      expect(screen.getByRole("button", { name }).querySelector("svg")).not.toBeNull();
    }
  });
});
