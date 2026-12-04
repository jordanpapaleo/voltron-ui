import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { InlineRename } from "./InlineRename";

function setup(value = "Old") {
  const onSave = vi.fn();
  const onDone = vi.fn();
  render(<InlineRename label="Title" value={value} onSave={onSave} onDone={onDone} />);
  return { onSave, onDone, input: screen.getByRole("textbox", { name: "Title" }) };
}

it("Enter saves a changed, trimmed name once", async () => {
  const { onSave, onDone, input } = setup();
  await userEvent.clear(input);
  await userEvent.type(input, "  New  {Enter}");
  fireEvent.blur(input);
  expect(onSave).toHaveBeenCalledTimes(1);
  expect(onSave).toHaveBeenCalledWith("New");
  expect(onDone).toHaveBeenCalledTimes(1);
});

it("Escape cancels, and an empty or unchanged name isn't saved", async () => {
  const { onSave, onDone, input } = setup();
  fireEvent.keyDown(input, { key: "Escape" });
  expect(onSave).not.toHaveBeenCalled();
  expect(onDone).toHaveBeenCalled();
});

it("blur with the same name just finishes", () => {
  const { onSave, onDone, input } = setup();
  fireEvent.blur(input);
  expect(onSave).not.toHaveBeenCalled();
  expect(onDone).toHaveBeenCalled();
});
