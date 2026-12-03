import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SettingRange, SettingSelect, SettingToggle } from "./controls";
import { ThemePicker } from "./ThemePicker";
import { THEMES } from "./themes";

it("SettingRange shows its value with the unit and reports numbers", () => {
  const onChange = vi.fn();
  render(<SettingRange label="Chat text size" value={14} min={11} max={20} onChange={onChange} />);
  expect(screen.getByText("Chat text size · 14px")).toBeInTheDocument();
  const slider = screen.getByRole("slider", { name: "Chat text size" });
  expect(slider).toHaveAttribute("min", "11");
  fireEvent.change(slider, { target: { value: "16" } });
  expect(onChange).toHaveBeenCalledWith(16);
});

it("SettingRange can show a unitless value", () => {
  render(
    <SettingRange
      label="Line height"
      value={1.6}
      min={1.2}
      max={2}
      step={0.1}
      unit=""
      onChange={() => {}}
    />,
  );
  expect(screen.getByText("Line height · 1.6")).toBeInTheDocument();
});

it("SettingSelect lists options and reports the choice", async () => {
  const onChange = vi.fn();
  render(
    <SettingSelect
      label="Code font"
      value="Menlo"
      options={["SF Mono", "Menlo"]}
      onChange={onChange}
    />,
  );
  const select = screen.getByRole("combobox", { name: "Code font" });
  expect(select).toHaveValue("Menlo");
  await userEvent.selectOptions(select, "SF Mono");
  expect(onChange).toHaveBeenCalledWith("SF Mono");
});

it("SettingSelect takes labelled options", () => {
  render(
    <SettingSelect
      label="Font"
      value="sans"
      options={[
        { value: "sans", label: "System sans" },
        { value: "serif", label: "Serif" },
      ]}
      onChange={() => {}}
    />,
  );
  expect(screen.getByRole("option", { name: "System sans" })).toHaveValue("sans");
});

it("SettingToggle is a labelled switch with an optional description", async () => {
  const onChange = vi.fn();
  render(
    <SettingToggle
      label="Launch at login"
      description="Opens when you sign in"
      checked={false}
      onChange={onChange}
    />,
  );
  const toggle = screen.getByRole("switch", { name: "Launch at login" });
  expect(toggle).not.toBeChecked();
  expect(screen.getByText("Opens when you sign in")).toBeInTheDocument();
  await userEvent.click(toggle);
  expect(onChange).toHaveBeenCalledWith(true);
});

it("ThemePicker is a radio group of every theme with the current one checked", async () => {
  const onChange = vi.fn();
  render(<ThemePicker value="nord" onChange={onChange} />);
  const group = screen.getByRole("radiogroup", { name: "Theme" });
  expect(group.querySelectorAll("input[type=radio]")).toHaveLength(THEMES.length);
  expect(screen.getByRole("radio", { name: "Nord" })).toBeChecked();
  expect(screen.getByRole("radio", { name: "Nord" }).closest("label")).toHaveAttribute(
    "data-theme",
    "nord",
  );
  await userEvent.click(screen.getByRole("radio", { name: "Dracula" }));
  expect(onChange).toHaveBeenCalledWith("dracula");
});

it("ThemePicker can show a subset", () => {
  render(<ThemePicker value="light" onChange={() => {}} themes={THEMES.slice(0, 2)} />);
  expect(screen.getAllByRole("radio")).toHaveLength(2);
});
