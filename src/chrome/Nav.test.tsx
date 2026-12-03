import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Nav } from "./Nav";

it("composes a labelled nav with a scrolling body", () => {
  render(
    <Nav label="Workspaces">
      <Nav.Header>brand</Nav.Header>
      <Nav.Body>body</Nav.Body>
      <Nav.Footer>foot</Nav.Footer>
    </Nav>,
  );
  expect(screen.getByRole("navigation", { name: "Workspaces" })).toHaveClass(
    "flex",
    "h-full",
    "flex-col",
  );
  expect(screen.getByText("body")).toHaveClass("min-h-0", "flex-1", "overflow-y-auto");
  expect(screen.getByText("foot")).toHaveClass("border-t", "justify-start");
  expect(screen.getByText("foot")).not.toHaveClass("justify-end");
});

it("Section renders its title and action slot", () => {
  render(
    <Nav.Section title="Workspaces" action={<button type="button">Add</button>}>
      rows
    </Nav.Section>,
  );
  expect(screen.getByText("Workspaces")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Add" })).toBeInTheDocument();
  expect(screen.getByText("rows")).toBeInTheDocument();
});

it("Row is a button that marks the current page and passes props through", async () => {
  const onClick = vi.fn();
  const { rerender } = render(
    <Nav.Row
      icon={<svg data-testid="icon" />}
      trailing={<span>3</span>}
      onClick={onClick}
      aria-expanded={false}
    >
      Forge
    </Nav.Row>,
  );
  const row = screen.getByRole("button", { name: /Forge/ });
  expect(row).toHaveAttribute("type", "button");
  expect(row).toHaveClass("vt-nav-row");
  expect(row).not.toHaveAttribute("aria-current");
  expect(row).toHaveAttribute("aria-expanded", "false");
  expect(screen.getByTestId("icon")).toBeInTheDocument();
  expect(screen.getByText("3")).toBeInTheDocument();
  await userEvent.click(row);
  expect(onClick).toHaveBeenCalledTimes(1);
  rerender(
    <Nav.Row current disabled>
      Forge
    </Nav.Row>,
  );
  expect(screen.getByRole("button", { name: "Forge" })).toHaveAttribute("aria-current", "page");
  expect(screen.getByRole("button", { name: "Forge" })).toBeDisabled();
});

it("Row can render as a link", () => {
  render(
    <Nav.Row as="a" href="#x">
      Docs
    </Nav.Row>,
  );
  const link = screen.getByRole("link", { name: "Docs" });
  expect(link).toHaveAttribute("href", "#x");
  expect(link).not.toHaveAttribute("type");
});

it("Title shows the app's mark and name at the top of the nav", () => {
  render(
    <Nav label="Navigation">
      <Nav.Header>
        <Nav.Title icon={<svg data-testid="mark" />}>Helm</Nav.Title>
      </Nav.Header>
    </Nav>,
  );
  const title = screen.getByText("Helm");
  expect(title).toHaveClass("flex", "items-center", "gap-2", "px-2", "py-2", "font-semibold");
  expect(title).toContainElement(screen.getByTestId("mark"));
});
