import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AccessCard } from "./AccessCard";
import type { AccessRequest } from "./types";

const request = (r: Partial<AccessRequest> = {}): AccessRequest => ({
  id: "r1",
  path: "/Users/me",
  requested: "/Users/me",
  reason: "to read the docs",
  exists: true,
  ...r,
});

describe("AccessCard", () => {
  it("shows the real folder and the symlink it was asked through", () => {
    render(<AccessCard request={request({ requested: "/code/app/cache" })} onAnswer={() => {}} />);
    const card = screen.getByRole("group", { name: "Access request" });
    expect(card).toHaveTextContent("Allow access to /Users/me?");
    expect(card).toHaveTextContent("(via symlink /code/app/cache)");
  });

  it("names only the folder when it was asked for directly", () => {
    render(<AccessCard request={request()} onAnswer={() => {}} />);
    const card = screen.getByRole("group", { name: "Access request" });
    expect(card).toHaveTextContent("Allow access to /Users/me?");
    expect(card).not.toHaveTextContent("via symlink");
  });

  it("hides Allow for a folder that doesn't exist and says why", () => {
    render(<AccessCard request={request({ exists: false })} onAnswer={() => {}} />);
    expect(screen.queryByRole("button", { name: "Allow" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Deny" })).toBeEnabled();
    expect(screen.getByText("That folder doesn't exist.")).toBeInTheDocument();
  });

  it("shows Allow, enabled, for a folder that exists", () => {
    render(<AccessCard request={request()} onAnswer={() => {}} />);
    expect(screen.getByRole("button", { name: "Allow" })).toBeEnabled();
  });

  it("shows a rejected answer in the card", async () => {
    const onAnswer = vi.fn().mockRejectedValue("That folder doesn't exist");
    render(<AccessCard request={request()} onAnswer={onAnswer} />);
    await userEvent.click(screen.getByRole("button", { name: "Allow" }));
    expect(onAnswer).toHaveBeenCalledWith(true);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn't answer: That folder doesn't exist",
    );
  });

  it("says when the folder changed since it was asked for", () => {
    render(
      <AccessCard
        request={request({ requested: "/code/app/cache", changedFrom: "/code/app/old" })}
        onAnswer={() => {}}
      />,
    );
    expect(screen.getByRole("group", { name: "Access request" })).toHaveTextContent(
      "/code/app/cache changed after it was asked for: it led to /code/app/old.",
    );
  });

  it("answers once while an answer is on its way", async () => {
    let finish = () => {};
    const onAnswer = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    render(<AccessCard request={request()} onAnswer={onAnswer} />);
    await userEvent.dblClick(screen.getByRole("button", { name: "Allow" }));
    expect(onAnswer).toHaveBeenCalledTimes(1);
    // Nothing to press meanwhile: the buttons are hidden, not disabled.
    expect(screen.queryByRole("button", { name: "Allow" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Deny" })).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    finish();
    expect(await screen.findByRole("button", { name: "Deny" })).toBeInTheDocument();
  });
});
