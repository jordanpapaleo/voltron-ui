import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { COMMON_SETTINGS_ORDER, orderSettingsSections, themesSettingsSection } from "./order";
import { SORTED_THEMES, THEMES } from "./themes";

const s = (...ids: string[]) => ids.map((id) => ({ id, label: id }));

describe("orderSettingsSections", () => {
  it("puts General first, then Typography, Themes, Models, Terminal, then the app's own in its order", () => {
    const ordered = orderSettingsSections(
      s("sync", "terminal", "typography", "vault", "models", "themes", "general", "about"),
    );
    expect(ordered.map((x) => x.id)).toEqual([
      "general",
      "typography",
      "themes",
      "models",
      "terminal",
      "sync",
      "vault",
      "about",
    ]);
  });

  it("documents the common order", () => {
    expect(COMMON_SETTINGS_ORDER).toEqual([
      "general",
      "typography",
      "themes",
      "models",
      "terminal",
    ]);
  });

  it("skips common sections an app doesn't have, and doesn't mutate its input", () => {
    const input = s("themes", "projects", "general");
    expect(orderSettingsSections(input).map((x) => x.id)).toEqual([
      "general",
      "themes",
      "projects",
    ]);
    expect(input.map((x) => x.id)).toEqual(["themes", "projects", "general"]);
  });

  it("orders anything with an id (e.g. React elements via a key function)", () => {
    const items = [{ key: "terminal" }, { key: "x" }, { key: "general" }];
    expect(orderSettingsSections(items, (i) => i.key).map((i) => i.key)).toEqual([
      "general",
      "terminal",
      "x",
    ]);
  });
});

describe("themesSettingsSection", () => {
  it("is a { id: 'themes', label, icon, render } section around ThemePicker", async () => {
    const onChange = vi.fn();
    const section = themesSettingsSection({ value: "dark", onChange });
    expect(section.id).toBe("themes");
    expect(section.label).toBe("Themes");
    expect(section.icon).toBeTruthy();
    render(<div>{section.render()}</div>);
    expect(screen.getByRole("radiogroup", { name: "Theme" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("radio", { name: "Light" }));
    expect(onChange).toHaveBeenCalledWith("light");
  });
});

describe("theme order", () => {
  it("themes section sorts light-first by name when no themes are given", () => {
    const section = themesSettingsSection({ value: "dark", onChange: () => {} });
    render(<div>{section.render()}</div>);
    const names = screen.getAllByRole("radio").map((r) => r.getAttribute("aria-label"));
    const expected = [...THEMES]
      .sort((a, b) =>
        a.colorScheme !== b.colorScheme
          ? a.colorScheme === "light"
            ? -1
            : 1
          : a.name.localeCompare(b.name),
      )
      .map((t) => t.name);
    expect(names).toEqual(expected);
    expect(SORTED_THEMES.map((t) => t.name)).toEqual(expected);
  });

  it("an explicit theme list keeps its own order", () => {
    const themes = [
      THEMES.find((t) => t.id === "dark"),
      THEMES.find((t) => t.id === "light"),
    ].filter((t) => t !== undefined);
    render(
      <div>{themesSettingsSection({ value: "dark", onChange: () => {}, themes }).render()}</div>,
    );
    expect(screen.getAllByRole("radio").map((r) => r.getAttribute("aria-label"))).toEqual([
      "Dark",
      "Light",
    ]);
  });
});
