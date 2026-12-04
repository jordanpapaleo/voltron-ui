import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MenuButton } from "./MenuButton";

it("shows the current choice, groups options and reports a pick", async () => {
  const onChange = vi.fn();
  const onSelect = vi.fn();
  render(
    <MenuButton
      label="Model"
      value="b"
      onChange={onChange}
      options={[
        { value: "a", label: "Alpha", group: "One" },
        { value: "b", label: "Beta", group: "One" },
        { value: "c", label: "Sign in…", group: "Two", onSelect },
      ]}
    />,
  );
  await userEvent.click(screen.getByRole("button", { name: "Model: Beta" }));
  expect(screen.getByText("One")).toBeInTheDocument();
  expect(screen.getByRole("menuitemradio", { name: "Beta" })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await userEvent.click(screen.getByRole("menuitemradio", { name: "Alpha" }));
  expect(onChange).toHaveBeenCalledWith("a");
  await userEvent.click(screen.getByRole("button", { name: "Model: Beta" }));
  await userEvent.click(screen.getByRole("menuitem", { name: "Sign in…" }));
  expect(onSelect).toHaveBeenCalled();
  expect(onChange).toHaveBeenCalledTimes(1);
});

it("shows the placeholder when nothing matches", () => {
  render(<MenuButton label="Mode" value="z" placeholder="Pick" onChange={() => {}} options={[]} />);
  expect(screen.getByRole("button", { name: "Mode: Pick" })).toBeInTheDocument();
});
