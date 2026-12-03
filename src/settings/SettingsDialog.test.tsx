import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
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
