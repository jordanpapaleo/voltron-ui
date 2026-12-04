import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SettingsDialog } from "./SettingsDialog";
import {
  applyTypography,
  DEFAULT_TYPOGRAPHY,
  getTypography,
  onTypography,
  resetTypography,
  setTypography,
  TYPOGRAPHY_FONTS,
  TYPOGRAPHY_KEY,
  TypographySettings,
  typographySettingsSection,
} from "./typography";

const root = document.documentElement;
const css = (name: string) => root.style.getPropertyValue(name);

afterEach(() => {
  localStorage.clear();
  for (const name of ["--vt-font-family", "--vt-font-size", "--vt-line-height"]) {
    root.style.removeProperty(name);
  }
  delete root.dataset.vtTypography;
});

describe("applyTypography (an app calls it at boot)", () => {
  it("applies the library defaults as CSS variables on :root and opts the page in", () => {
    const values = applyTypography();
    expect(values).toEqual(DEFAULT_TYPOGRAPHY);
    expect(css("--vt-font-family")).toBe(TYPOGRAPHY_FONTS[0].family);
    expect(css("--vt-font-size")).toBe(`${DEFAULT_TYPOGRAPHY.fontSize}px`);
    expect(css("--vt-line-height")).toBe(String(DEFAULT_TYPOGRAPHY.lineHeight));
    expect(root).toHaveAttribute("data-vt-typography");
  });

  it("uses the app's own defaults when nothing is saved", () => {
    applyTypography({ defaults: { fontSize: 16, lineHeight: 1.7 } });
    expect(css("--vt-font-size")).toBe("16px");
    expect(css("--vt-line-height")).toBe("1.7");
    expect(getTypography()).toEqual({ font: "system", fontSize: 16, lineHeight: 1.7 });
  });

  it("applies saved values over the defaults", () => {
    localStorage.setItem(TYPOGRAPHY_KEY, JSON.stringify({ font: "serif", fontSize: 18 }));
    applyTypography({ defaults: { fontSize: 16 } });
    expect(css("--vt-font-family")).toBe(TYPOGRAPHY_FONTS[1].family);
    expect(css("--vt-font-size")).toBe("18px");
  });

  it("drops unknown or invalid saved values, and clamps numbers into range", () => {
    localStorage.setItem(
      TYPOGRAPHY_KEY,
      JSON.stringify({ font: "comic", fontSize: 99, lineHeight: "tall", extra: 1 }),
    );
    expect(applyTypography()).toEqual({ ...DEFAULT_TYPOGRAPHY, fontSize: 24 });
  });

  it("ignores a corrupt saved value", () => {
    localStorage.setItem(TYPOGRAPHY_KEY, "{not json");
    expect(applyTypography()).toEqual(DEFAULT_TYPOGRAPHY);
  });
});

describe("migrateFrom (copy an app's old values once)", () => {
  it("copies valid old values when nothing is saved yet, and saves them", () => {
    const migrateFrom = vi.fn(() => ({ font: "mono" as const, fontSize: 17, lineHeight: 9 }));
    expect(applyTypography({ migrateFrom })).toEqual({
      font: "mono",
      fontSize: 17,
      lineHeight: 2.2,
    });
    expect(JSON.parse(localStorage.getItem(TYPOGRAPHY_KEY) ?? "null")).toEqual({
      font: "mono",
      fontSize: 17,
      lineHeight: 2.2,
    });
  });

  it("runs only once: never after something is saved", () => {
    const migrateFrom = vi.fn(() => ({ fontSize: 20 }));
    applyTypography({ migrateFrom });
    setTypography({ fontSize: 13 });
    applyTypography({ migrateFrom });
    expect(migrateFrom).toHaveBeenCalledTimes(1);
    expect(getTypography().fontSize).toBe(13);
  });

  it("an empty migration still marks it done, and Restore Defaults never re-imports", () => {
    const migrateFrom = vi.fn(() => ({ fontSize: 20 }));
    applyTypography({ migrateFrom });
    resetTypography();
    applyTypography({ migrateFrom });
    expect(migrateFrom).toHaveBeenCalledTimes(1);
    expect(getTypography()).toEqual(DEFAULT_TYPOGRAPHY);
    const none = vi.fn(() => undefined);
    localStorage.clear();
    applyTypography({ migrateFrom: none });
    applyTypography({ migrateFrom: none });
    expect(none).toHaveBeenCalledTimes(1);
  });

  it("a throwing migration is ignored", () => {
    expect(
      applyTypography({
        migrateFrom: () => {
          throw new Error("old store gone");
        },
      }),
    ).toEqual(DEFAULT_TYPOGRAPHY);
  });
});

describe("setTypography / resetTypography / onTypography", () => {
  it("saves, applies and tells listeners", () => {
    applyTypography({ defaults: { fontSize: 16 } });
    const seen = vi.fn();
    const off = onTypography(seen);
    const next = setTypography({ lineHeight: 1.83 });
    expect(next.lineHeight).toBe(1.8);
    expect(next.fontSize).toBe(16);
    expect(css("--vt-line-height")).toBe("1.8");
    expect(seen).toHaveBeenCalledWith(next);
    off();
    setTypography({ fontSize: 12 });
    expect(seen).toHaveBeenCalledTimes(1);
  });

  it("reset goes back to the app's defaults", () => {
    applyTypography({ defaults: { fontSize: 16, font: "serif" } });
    setTypography({ fontSize: 22, font: "mono" });
    expect(resetTypography()).toEqual({ font: "serif", fontSize: 16, lineHeight: 1.6 });
    expect(css("--vt-font-size")).toBe("16px");
  });
});

describe("TypographySettings (the shared Settings › Typography section)", () => {
  it("has Font, Font size, Line height, a preview and Restore Defaults", async () => {
    applyTypography({ defaults: { fontSize: 16 } });
    render(<TypographySettings />);
    const font = screen.getByRole("combobox", { name: "Font" });
    expect(Array.from((font as HTMLSelectElement).options).map((o) => o.textContent)).toEqual([
      "System",
      "Serif",
      "Mono",
    ]);
    await userEvent.selectOptions(font, "serif");
    expect(getTypography().font).toBe("serif");

    fireEvent.change(screen.getByRole("slider", { name: "Font size" }), {
      target: { value: "20" },
    });
    expect(getTypography().fontSize).toBe(20);
    expect(screen.getByText(/Font size · 20px/)).toBeInTheDocument();

    fireEvent.change(screen.getByRole("slider", { name: "Line height" }), {
      target: { value: "2" },
    });
    expect(getTypography().lineHeight).toBe(2);

    const preview = screen.getByTestId("vt-typography-preview");
    expect(preview).toHaveTextContent("The quick brown fox jumps over the lazy dog.");
    expect(preview.style.fontFamily).toBe("var(--vt-font-family)");
    expect(preview.style.fontSize).toBe("var(--vt-font-size)");

    await userEvent.click(screen.getByRole("button", { name: "Restore Defaults" }));
    expect(getTypography()).toEqual({ font: "system", fontSize: 16, lineHeight: 1.6 });
    expect(screen.getByText(/Font size · 16px/)).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Font" })).toHaveValue("system");
  });
});

describe("typographySettingsSection", () => {
  it("is a { id: 'typography', label, icon, render } section for SettingsDialog", () => {
    const section = typographySettingsSection();
    expect(section.id).toBe("typography");
    expect(section.label).toBe("Typography");
    expect(section.icon).toBeTruthy();
    render(
      <SettingsDialog onClose={() => {}}>
        <SettingsDialog.Section id={section.id} label={section.label} icon={section.icon}>
          {section.render()}
        </SettingsDialog.Section>
      </SettingsDialog>,
    );
    expect(screen.getByRole("tab", { name: "Typography" })).toBeInTheDocument();
    expect(screen.getByRole("slider", { name: "Font size" })).toBeInTheDocument();
  });

  it("uses its own defaults for Restore Defaults", async () => {
    const section = typographySettingsSection({ defaults: { fontSize: 18 } });
    render(<div>{section.render()}</div>);
    await userEvent.click(screen.getByRole("button", { name: "Restore Defaults" }));
    expect(getTypography({ fontSize: 18 }).fontSize).toBe(18);
    expect(css("--vt-font-size")).toBe("18px");
  });
});

describe("styles.css follows the typography variables", () => {
  const styles = readFileSync(resolve(process.cwd(), "src/styles.css"), "utf8");

  it("styles app text from the variables once the app opts in", () => {
    const rule = styles.slice(styles.indexOf(":root[data-vt-typography] body"));
    expect(rule).toMatch(/font-family: var\(--vt-font-family\)/);
    expect(rule).toMatch(/font-size: var\(--vt-font-size\)/);
    expect(rule).toMatch(/line-height: var\(--vt-line-height\)/);
  });

  it("has a .vt-text class for content surfaces, and chat prose follows too", () => {
    expect(styles).toMatch(/\.vt-text\s*\{[^}]*var\(--vt-font-size/);
    expect(styles).toMatch(/:root\[data-vt-typography\] \.vt-chat-prose/);
  });
});
