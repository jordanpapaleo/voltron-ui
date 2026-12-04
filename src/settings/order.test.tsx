import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { COMMON_SETTINGS_ORDER, orderSettingsSections, themesSettingsSection } from "./order";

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
