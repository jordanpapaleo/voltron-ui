// The demo (demo/main.tsx) as a user sees it: theme controls stay in step
// with the document across app switches, and its favicon is a small export.
import { statSync } from "node:fs";
import { resolve } from "node:path";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Demo } from "../demo/main";

beforeEach(() => {
  localStorage.clear();
  document.documentElement.dataset.theme = "dark";
  Element.prototype.scrollIntoView = vi.fn();
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

it("switching apps keeps the toolbar toggle and Settings in sync with data-theme", async () => {
  render(<Demo />);
  await userEvent.click(screen.getByRole("button", { name: "Toggle theme" }));
  expect(document.documentElement.dataset.theme).toBe("light");
  // Switch app shape: the Shell remounts.
  const apps = screen.getByRole("navigation", { name: "Apps" });
  await userEvent.click(within(apps).getByText("Helm"));
  expect(document.documentElement.dataset.theme).toBe("light");
  // Settings shows the applied theme…
  await userEvent.click(screen.getAllByRole("button", { name: /Settings/ })[0]);
  await userEvent.click(screen.getByRole("tab", { name: "Themes" }));
  expect(screen.getByRole("radio", { name: /Light/ })).toBeChecked();
  act(() => screen.getByRole("button", { name: "Close settings" }).click());
  // …and one press of the toggle visibly flips it back.
  await userEvent.click(screen.getByRole("button", { name: "Toggle theme" }));
  expect(document.documentElement.dataset.theme).toBe("dark");
});

it("the favicon is a small export (the source art stays in assets/)", () => {
  const favicon = resolve(process.cwd(), "demo/public/app-icon.png");
  expect(statSync(favicon).size).toBeLessThan(50 * 1024);
  const source = resolve(process.cwd(), "assets/voltron-icon.png");
  expect(statSync(source).size).toBeGreaterThan(0);
});
