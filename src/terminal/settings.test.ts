import { applyTerminalSettings, TERMINAL_SETTINGS_KEY } from "./settings";

const css = (name: string) => document.documentElement.style.getPropertyValue(name);

afterEach(() => {
  localStorage.clear();
  document.documentElement.style.removeProperty("--font-mono");
  document.documentElement.style.removeProperty("--terminal-font-size");
});

describe("applyTerminalSettings (an app calls it at boot)", () => {
  it("applies the saved font and size to :root", () => {
    localStorage.setItem(TERMINAL_SETTINGS_KEY, JSON.stringify({ font: "SF Mono", fontSize: 99 }));
    applyTerminalSettings();
    expect(css("--font-mono")).toBe('"SF Mono", ui-monospace, monospace');
    // Clamped to the allowed range.
    expect(css("--terminal-font-size")).toBe("18px");
  });

  it("does nothing when nothing is saved (the app's own mono font stays)", () => {
    applyTerminalSettings();
    expect(css("--font-mono")).toBe("");
    expect(css("--terminal-font-size")).toBe("");
  });

  it("ignores a corrupt saved value", () => {
    localStorage.setItem(TERMINAL_SETTINGS_KEY, "{not json");
    applyTerminalSettings();
    expect(css("--font-mono")).toBe("");
  });
});
