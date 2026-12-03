import { render, screen } from "@testing-library/react";
import { Toolbar } from "./Toolbar";

function stubPlatform(platform: string) {
  vi.spyOn(navigator, "platform", "get").mockReturnValue(platform);
}

afterEach(() => vi.restoreAllMocks());

it("is the draggable Workspace toolbar strip", () => {
  stubPlatform("Linux x86_64");
  render(
    <Toolbar>
      <Toolbar.DragRegion>crumb</Toolbar.DragRegion>
    </Toolbar>,
  );
  const bar = screen.getByRole("toolbar", { name: "Workspace" });
  expect(bar).toHaveAttribute("data-tauri-drag-region");
  expect(bar).toHaveClass(
    "flex",
    "h-10",
    "shrink-0",
    "select-none",
    "items-center",
    "gap-1",
    "border-b",
    "pl-2",
  );
  const region = screen.getByText("crumb");
  expect(region).toHaveAttribute("data-tauri-drag-region");
  expect(region).toHaveClass("flex-1", "min-w-0");
});

it("leaves room for the macOS traffic lights", () => {
  stubPlatform("MacIntel");
  render(<Toolbar label="Main">x</Toolbar>);
  expect(screen.getByRole("toolbar", { name: "Main" })).toHaveClass("pl-[84px]");
});
