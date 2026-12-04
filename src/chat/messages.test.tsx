import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AgentTurn } from "./AgentTurn";
import type { Turn } from "./turns";
import { UserBubble } from "./UserBubble";

const fileUrl = (path: string) => `asset://localhost${path}`;

const baseTurn: Turn = {
  status: "done",
  liveThinking: "",
  text: "",
  liveText: "",
  steps: [],
};

describe("UserBubble", () => {
  it("is labelled You · time, keeps line breaks and wraps long tokens", () => {
    render(
      <UserBubble
        fileUrl={fileUrl}
        user={{
          text: `line one\nline two ${"x".repeat(300)}`,
          queued: false,
          attachments: [],
          at: "2026-12-01T22:41:00Z",
        }}
      />,
    );
    expect(screen.getByText(/^You$/)).toBeInTheDocument();
    const body = screen.getByText(/line one/);
    expect(body).toHaveClass("whitespace-pre-wrap");
    expect(body).toHaveClass("break-words");
  });

  it("shows the queued note while queued", () => {
    render(<UserBubble fileUrl={fileUrl} user={{ text: "next", queued: true, attachments: [] }} />);
    expect(
      screen.getByText("Queued — the agent reads this after its current step"),
    ).toBeInTheDocument();
  });

  it("shows attachment thumbnails that open full size and close with Esc", async () => {
    render(
      <UserBubble
        fileUrl={fileUrl}
        user={{
          text: "look",
          queued: false,
          attachments: [{ path: "/a/shot.png", mediaType: "image/png", width: 10, height: 10 }],
        }}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Open image shot.png" }));
    expect(screen.getByRole("dialog", { name: "shot.png" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "shot.png" })).toHaveAttribute(
      "src",
      "asset://localhost/a/shot.png",
    );
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

describe("AgentTurn", () => {
  it("collapses the thought row by default and toggles it", async () => {
    render(
      <AgentTurn
        turn={{ ...baseTurn, thinking: { text: "plan it", durationMs: 6200 } }}
        onRetry={() => {}}
      />,
    );
    const row = screen.getByRole("button", { name: /Thought for 6s/ });
    expect(row).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("plan it")).not.toBeInTheDocument();
    await userEvent.click(row);
    expect(screen.getByText("plan it")).toBeInTheDocument();
  });

  it("renders markdown prose", () => {
    render(<AgentTurn turn={{ ...baseTurn, text: "Use `pnpm dev` **now**" }} onRetry={() => {}} />);
    expect(screen.getByText("pnpm dev").tagName).toBe("CODE");
    expect(screen.getByText("now").tagName).toBe("STRONG");
  });

  it("the steps card shows the count, total +/− and each step", () => {
    render(
      <AgentTurn
        turn={{
          ...baseTurn,
          steps: [
            {
              id: "1",
              kind: "Read",
              target: "a.md",
              toolName: "Read",
              status: "Done",
              linesAdded: 0,
              linesRemoved: 0,
              output: "",
            },
            {
              id: "2",
              kind: "Created",
              target: "b.tsx",
              toolName: "Write",
              status: "Done",
              linesAdded: 84,
              linesRemoved: 0,
              output: "",
            },
            {
              id: "3",
              kind: "Edited",
              target: "c.ts",
              toolName: "Edit",
              status: "Done",
              linesAdded: 21,
              linesRemoved: 3,
              output: "",
            },
            {
              id: "4",
              kind: "Terminal",
              target: "pnpm test",
              toolName: "Bash",
              status: "Failed",
              linesAdded: 0,
              linesRemoved: 0,
              output: "1 test failed",
            },
          ],
        }}
        onRetry={() => {}}
      />,
    );
    const card = screen.getByRole("list", { name: "Steps" });
    const header = screen.getByText("4 steps").parentElement as HTMLElement;
    expect(within(header).getByText("+105")).toBeInTheDocument();
    expect(within(header).getByText("−3")).toBeInTheDocument();
    const rows = within(card).getAllByRole("listitem");
    expect(within(rows[1]).getByText("Created")).toBeInTheDocument();
    expect(within(rows[3]).getByText("1 test failed")).toBeInTheDocument();
    expect(within(rows[3]).getByLabelText("Failed")).toBeInTheDocument();
  });

  it("a runtime error shows an inline block with Retry", async () => {
    const onRetry = vi.fn();
    render(
      <AgentTurn
        turn={{ ...baseTurn, error: { message: "Claude Code exited", retryable: true } }}
        onRetry={onRetry}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Claude Code exited");
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalled();
  });

  it("a stopped turn says so", () => {
    render(<AgentTurn turn={{ ...baseTurn, stopped: true }} onRetry={() => {}} />);
    expect(screen.getByText("Stopped")).toBeInTheDocument();
  });
});

describe("AgentTurn images", () => {
  it("renders markdown images as links, never auto-loading remote URLs", () => {
    const { container } = render(
      <AgentTurn
        turn={{ ...baseTurn, text: "![chart](https://evil.example/x.png?d=secret)" }}
        onRetry={() => {}}
      />,
    );
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByRole("link", { name: /chart/ })).toHaveAttribute(
      "href",
      "https://evil.example/x.png?d=secret",
    );
  });
});

describe("AgentTurn links and step actions", () => {
  it("links open through openUrl, not the webview", async () => {
    const openUrl = vi.fn();
    render(
      <AgentTurn
        turn={{ ...baseTurn, text: "See [the docs](https://example.com/docs)" }}
        onRetry={() => {}}
        openUrl={openUrl}
      />,
    );
    await userEvent.click(screen.getByRole("link", { name: "the docs" }));
    expect(openUrl).toHaveBeenCalledWith("https://example.com/docs");
  });

  it("each step row shows the app's actions for it", () => {
    render(
      <AgentTurn
        turn={{
          ...baseTurn,
          steps: [
            {
              id: "1",
              kind: "Terminal",
              target: "pnpm test",
              toolName: "Bash",
              status: "Done",
              linesAdded: 0,
              linesRemoved: 0,
              output: "",
            },
            {
              id: "2",
              kind: "Read",
              target: "a.md",
              toolName: "Read",
              status: "Done",
              linesAdded: 0,
              linesRemoved: 0,
              output: "",
            },
          ],
        }}
        onRetry={() => {}}
        turnActions={(step) =>
          step.kind === "Terminal" ? <button type="button">Open {step.target}</button> : null
        }
      />,
    );
    const rows = within(screen.getByRole("list", { name: "Steps" })).getAllByRole("listitem");
    expect(within(rows[0]).getByRole("button", { name: "Open pnpm test" })).toBeInTheDocument();
    expect(within(rows[1]).queryByRole("button")).not.toBeInTheDocument();
  });
});
