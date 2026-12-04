import { render, screen } from "@testing-library/react";
import { IconRail } from "./IconRail";

it("is a narrow navigation column", () => {
  render(
    <IconRail>
      <button type="button">A</button>
      <IconRail.Divider />
      <IconRail.Spacer />
    </IconRail>,
  );
  const rail = screen.getByRole("navigation", { name: "Navigation rail" });
  expect(rail).toHaveClass("flex", "w-[52px]", "shrink-0", "flex-col", "items-center");
  expect(rail.querySelector(".flex-1")).toBeInTheDocument();
  expect(rail.querySelector("[aria-hidden='true']")).toBeInTheDocument();
});

it("takes its own label", () => {
  render(<IconRail label="Workspace rail">x</IconRail>);
  expect(screen.getByRole("navigation", { name: "Workspace rail" })).toBeInTheDocument();
});

it("puts a footer at the bottom, styled like the side panel's footer", () => {
  render(
    <IconRail footer={<button type="button">Settings</button>}>
      <button type="button">A</button>
    </IconRail>,
  );
  const rail = screen.getByRole("navigation", { name: "Navigation rail" });
  const footer = screen.getByRole("button", { name: "Settings" }).parentElement as HTMLElement;
  expect(footer).toHaveAttribute("data-vt-rail-footer");
  expect(footer).toHaveClass("vt-border", "border-t", "mt-auto");
  expect(rail.lastElementChild).toBe(footer);
});
