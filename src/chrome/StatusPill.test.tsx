import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { STATUS_TONES, StatusDot, StatusPill } from "./StatusPill";

it("defines the suite's status tones", () => {
  expect(STATUS_TONES).toEqual(["ok", "warning", "error", "neutral", "busy"]);
});

it.each(STATUS_TONES)("the %s dot uses its shared tone class", (tone) => {
  const { container } = render(<StatusDot tone={tone} />);
  const dot = container.firstElementChild;
  expect(dot).toHaveClass("vt-status-dot", `vt-status-${tone}`);
  expect(dot).toHaveAttribute("aria-hidden", "true");
});

it("a read-only pill is text with its dot", () => {
  render(<StatusPill tone="ok" label="Active" />);
  expect(screen.queryByRole("button")).not.toBeInTheDocument();
  const pill = screen.getByText("Active");
  expect(pill.closest(".vt-status-pill")?.querySelector(".vt-status-ok")).toBeInTheDocument();
});

it("a clickable pill is a button with its own accessible name and tooltip", async () => {
  const onClick = vi.fn();
  render(
    <StatusPill
      tone="error"
      label="gateway offline"
      ariaLabel="Start gateway"
      title="Click to start the gateway"
      onClick={onClick}
    />,
  );
  const button = screen.getByRole("button", { name: "Start gateway" });
  expect(button).toHaveAttribute("title", "Click to start the gateway");
  expect(button).toHaveClass("vt-status-pill");
  expect(button).toHaveTextContent("gateway offline");
  await userEvent.click(button);
  expect(onClick).toHaveBeenCalledTimes(1);
});

it("can be disabled while busy", () => {
  render(<StatusPill tone="busy" label="connecting…" onClick={() => {}} disabled />);
  expect(screen.getByRole("button", { name: "connecting…" })).toBeDisabled();
});

it("a labelled dot is an image with that name and tooltip", () => {
  render(<StatusDot tone="warning" label="Needs attention" />);
  const dot = screen.getByRole("img", { name: "Needs attention" });
  expect(dot).toHaveAttribute("title", "Needs attention");
  expect(dot).not.toHaveAttribute("aria-hidden");
});
