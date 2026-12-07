import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { MenuButton } from "../chrome/MenuButton";
import { SettingsDialog } from "./SettingsDialog";

function Dialog({
  onClose = vi.fn(),
  initial = "themes",
}: {
  onClose?: () => void;
  initial?: string;
}) {
  return (
    <SettingsDialog defaultSection={initial} onClose={onClose}>
      <SettingsDialog.Section id="general" label="General" icon={<svg data-testid="icon" />}>
        general body
      </SettingsDialog.Section>
      <SettingsDialog.Section id="typography" label="Typography">
        typography body
      </SettingsDialog.Section>
      <SettingsDialog.Section id="themes" label="Themes">
        themes body
      </SettingsDialog.Section>
    </SettingsDialog>
  );
}

it("is a modal dialog with sections on the left and the chosen one on the right", () => {
  render(<Dialog />);
  const dialog = screen.getByRole("dialog", { name: "Settings" });
  expect(dialog).toHaveAttribute("aria-modal", "true");
  expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual([
    "General",
    "Typography",
    "Themes",
  ]);
  expect(screen.getByRole("tab", { name: "Themes" })).toHaveAttribute("aria-selected", "true");
  expect(screen.getByRole("tabpanel")).toHaveTextContent("themes body");
  expect(screen.getByRole("heading", { name: "Themes" })).toBeInTheDocument();
  expect(screen.getByTestId("icon")).toBeInTheDocument();
});

it("falls back to the first section for an unknown default", () => {
  render(<Dialog initial="nope" />);
  expect(screen.getByRole("tabpanel")).toHaveTextContent("general body");
});

it("switches sections by click and arrow keys, wrapping around", async () => {
  render(<Dialog />);
  await userEvent.click(screen.getByRole("tab", { name: "General" }));
  expect(screen.getByRole("tabpanel")).toHaveTextContent("general body");
  await userEvent.keyboard("{ArrowDown}");
  expect(screen.getByRole("tab", { name: "Typography" })).toHaveFocus();
  expect(screen.getByRole("tabpanel")).toHaveTextContent("typography body");
  await userEvent.keyboard("{ArrowUp}{ArrowUp}");
  expect(screen.getByRole("tab", { name: "Themes" })).toHaveFocus();
});

it("closes from the close button, Escape and the backdrop, not from inside", async () => {
  const onClose = vi.fn();
  render(<Dialog onClose={onClose} />);
  await userEvent.click(screen.getByRole("tabpanel"));
  expect(onClose).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "Close settings" }));
  await userEvent.keyboard("{Escape}");
  await userEvent.click(screen.getByTestId("vt-settings-backdrop"));
  expect(onClose).toHaveBeenCalledTimes(3);
});

it("focuses the chosen section on open and gives focus back on close", () => {
  function Host() {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button type="button" onClick={() => setOpen(true)}>
          Open
        </button>
        {open && <Dialog onClose={() => setOpen(false)} />}
      </>
    );
  }
  render(<Host />);
  const opener = screen.getByRole("button", { name: "Open" });
  opener.focus();
  act(() => opener.click());
  expect(screen.getByRole("tab", { name: "Themes" })).toHaveFocus();
  act(() => screen.getByRole("button", { name: "Close settings" }).click());
  expect(opener).toHaveFocus();
});

it("can be controlled for deep links", async () => {
  const onSectionChange = vi.fn();
  render(
    <SettingsDialog section="typography" onSectionChange={onSectionChange} onClose={() => {}}>
      <SettingsDialog.Section id="general" label="General">
        g
      </SettingsDialog.Section>
      <SettingsDialog.Section id="typography" label="Typography">
        t
      </SettingsDialog.Section>
    </SettingsDialog>,
  );
  expect(screen.getByRole("tabpanel")).toHaveTextContent("t");
  await userEvent.click(screen.getByRole("tab", { name: "General" }));
  expect(onSectionChange).toHaveBeenCalledWith("general");
  expect(screen.getByRole("tabpanel")).toHaveTextContent("t");
});

describe("a real modal", () => {
  function WithBackground({ onChange = vi.fn() }: { onChange?: (v: string) => void }) {
    return (
      <>
        <button type="button">Background</button>
        <SettingsDialog defaultSection="general" onClose={() => {}}>
          <SettingsDialog.Section id="general" label="General">
            <input aria-label="Name" />
            <MenuButton
              label="Size"
              value="m"
              options={[
                { value: "s", label: "Small" },
                { value: "m", label: "Medium" },
              ]}
              onChange={onChange}
            />
          </SettingsDialog.Section>
          <SettingsDialog.Section id="other" label="Other">
            other body
          </SettingsDialog.Section>
        </SettingsDialog>
      </>
    );
  }

  it("Tab from last control wraps to first", async () => {
    render(<WithBackground />);
    expect(screen.getByRole("tab", { name: "General" })).toHaveFocus();
    await userEvent.tab(); // Close settings
    await userEvent.tab(); // Name
    await userEvent.tab(); // Size
    expect(screen.getByRole("button", { name: /Size/ })).toHaveFocus();
    await userEvent.tab();
    expect(screen.getByRole("tab", { name: "General" })).toHaveFocus();
  });

  it("Shift-Tab from first wraps to last", async () => {
    render(<WithBackground />);
    expect(screen.getByRole("tab", { name: "General" })).toHaveFocus();
    await userEvent.tab({ shift: true });
    expect(screen.getByRole("button", { name: /Size/ })).toHaveFocus();
  });

  it("background button is inert, and stops being inert on close", () => {
    const view = render(<WithBackground />);
    const background = screen.getByRole("button", { name: "Background", hidden: true });
    expect(background.closest("[inert]")).not.toBeNull();
    expect(screen.getByRole("dialog").closest("[inert]")).toBeNull();
    view.rerender(<button type="button">Background</button>);
    expect(screen.getByRole("button", { name: "Background" }).closest("[inert]")).toBeNull();
  });

  it("a region marked data-vt-keep-live (the app's toasts) stays live while open", () => {
    render(
      <>
        <div aria-live="polite" data-vt-keep-live="">
          <button type="button">Dismiss notification</button>
        </div>
        <WithBackground />
      </>,
    );
    expect(
      screen.getByRole("button", { name: "Dismiss notification" }).closest("[inert]"),
    ).toBeNull();
    expect(
      screen.getByRole("button", { name: "Background", hidden: true }).closest("[inert]"),
    ).not.toBeNull();
  });

  it("portalled select menu stays reachable", async () => {
    const onChange = vi.fn();
    render(<WithBackground onChange={onChange} />);
    await userEvent.click(screen.getByRole("button", { name: /Size/ }));
    const menu = screen.getByRole("menu");
    expect(menu.closest("[inert]")).toBeNull();
    await userEvent.click(screen.getByRole("menuitemradio", { name: "Small" }));
    expect(onChange).toHaveBeenCalledWith("s");
  });

  it("Escape in an open menu closes the menu, not Settings", async () => {
    const onClose = vi.fn();
    render(
      <SettingsDialog onClose={onClose}>
        <SettingsDialog.Section id="general" label="General">
          <MenuButton
            label="Size"
            value="m"
            options={[{ value: "m", label: "Medium" }]}
            onChange={() => {}}
          />
        </SettingsDialog.Section>
      </SettingsDialog>,
    );
    await userEvent.click(screen.getByRole("button", { name: /Size/ }));
    expect(screen.getByRole("menu")).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("tab stops", () => {
  it("with the second section active, Shift-Tab from its tab wraps to the last control", async () => {
    render(
      <SettingsDialog defaultSection="other" onClose={() => {}}>
        <SettingsDialog.Section id="general" label="General">
          general body
        </SettingsDialog.Section>
        <SettingsDialog.Section id="other" label="Other">
          <input aria-label="Name" />
          <input type="hidden" name="secret" />
          <button type="button" tabIndex={-1}>
            Not a stop
          </button>
        </SettingsDialog.Section>
      </SettingsDialog>,
    );
    expect(screen.getByRole("tab", { name: "Other" })).toHaveFocus();
    await userEvent.tab({ shift: true });
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveFocus();
    await userEvent.tab();
    expect(screen.getByRole("tab", { name: "Other" })).toHaveFocus();
  });

  it("a persistent menu in the inert background doesn't block Escape", async () => {
    const onClose = vi.fn();
    render(
      <>
        <div role="menu" aria-label="Background menu" />
        <SettingsDialog onClose={onClose}>
          <SettingsDialog.Section id="general" label="General">
            body
          </SettingsDialog.Section>
        </SettingsDialog>
      </>,
    );
    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
