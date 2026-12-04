// Ported from Forge's ModelsTab.test.tsx. Forge's separate `claude_status` /
// `codex_status` commands are the plugin's one `agents_status`; the default
// model is a prop instead of Forge's settings store.
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { type FakeChatBackend, fakeChatBackend } from "../../test/fake-chat-backend";
import type { ClaudeStatus, CodexStatus } from "../types";
import { ModelsSection, type ModelsSectionProps } from "./ModelsSection";

const codexSignedIn: CodexStatus = {
  installed: true,
  version: "0.169.0",
  signedIn: true,
  plan: "plus",
  models: [
    { id: "gpt-6.2-sol", label: "GPT-6.2-Sol", isDefault: true },
    { id: "gpt-6.2-astra", label: "GPT-6.2-Astra", isDefault: false },
  ],
};

const base: ClaudeStatus = {
  installed: true,
  path: "/opt/homebrew/bin/claude",
  version: "2.1.328",
  loggedIn: true,
  authMethod: "claude.ai",
  email: "me@example.com",
  plan: "pro",
  loginExpiresAt: null,
};

let backend: FakeChatBackend;
let claude: ClaudeStatus;
let codex: CodexStatus;
let statusCalls: number;

beforeEach(() => {
  backend = fakeChatBackend();
  claude = base;
  codex = codexSignedIn;
  statusCalls = 0;
  backend.handle("agentsStatus", async () => {
    statusCalls += 1;
    return { claude, codex };
  });
});

function renderSection(props: Partial<ModelsSectionProps> = {}) {
  return render(<ModelsSection backend={backend} appName="Forge" {...props} />);
}

it("shows a signed-in subscription with plan, account, version and path", async () => {
  renderSection();
  expect(await screen.findByText(/Signed in · Pro plan · me@example.com/)).toBeInTheDocument();
  expect(screen.getByText(/2\.1\.328/)).toBeInTheDocument();
  expect(screen.getByText(/\/opt\/homebrew\/bin\/claude/)).toBeInTheDocument();
  const section = screen.getByRole("region", { name: "Claude Code" });
  expect(within(section).getByText(/Forge never sees your token/)).toBeInTheDocument();
});

it("explains how to sign in when signed out", async () => {
  claude = { ...base, loggedIn: false, email: null, plan: null };
  renderSection();
  const section = await screen.findByRole("region", { name: "Claude Code" });
  expect(await within(section).findByText("Not signed in")).toBeInTheDocument();
  expect(screen.getByText("claude auth login")).toBeInTheDocument();
});

it("explains how to install when missing", async () => {
  claude = { ...base, installed: false, loggedIn: false, path: null, version: null };
  renderSection();
  expect(await screen.findByText("Claude Code not found")).toBeInTheDocument();
});

it("Recheck runs the check again", async () => {
  renderSection();
  const section = await screen.findByRole("region", { name: "Claude Code" });
  await within(section).findByText(/Signed in/);
  const before = statusCalls;
  await userEvent.click(within(section).getByRole("button", { name: "Recheck" }));
  await vi.waitFor(() => expect(statusCalls).toBe(before + 1));
});

it("a failed check is reported", async () => {
  const onError = vi.fn();
  backend.handle("agentsStatus", async () => {
    throw new Error("nope");
  });
  renderSection({ onError });
  await vi.waitFor(() =>
    expect(onError).toHaveBeenCalledWith("Couldn't check Claude Code", expect.any(Error)),
  );
});

describe("OpenAI (Codex)", () => {
  it("shows a signed-in ChatGPT plan, version and model count", async () => {
    renderSection();
    const card = await screen.findByRole("region", { name: "OpenAI (Codex)" });
    expect(await within(card).findByText("Signed in · Plus plan")).toBeInTheDocument();
    expect(within(card).getByText(/0\.169\.0 · 2 models/)).toBeInTheDocument();
  });

  it("explains how to install Codex when it's missing", async () => {
    codex = { installed: false, version: null, signedIn: false, plan: null, models: [] };
    renderSection();
    const card = await screen.findByRole("region", { name: "OpenAI (Codex)" });
    expect(await within(card).findByText("brew install codex")).toBeInTheDocument();
  });

  it("signs in with ChatGPT and shows the result", async () => {
    codex = { ...codexSignedIn, signedIn: false, plan: null, models: [] };
    const start = vi.fn(async () => codexSignedIn);
    backend.handle("codexLoginStart", start);
    renderSection();
    const card = await screen.findByRole("region", { name: "OpenAI (Codex)" });
    await userEvent.click(
      await within(card).findByRole("button", { name: "Sign in with ChatGPT" }),
    );
    expect(start).toHaveBeenCalled();
    expect(await within(card).findByText("Signed in · Plus plan")).toBeInTheDocument();
  });

  it("while signing in, shows the sign-in link and can cancel", async () => {
    codex = { ...codexSignedIn, signedIn: false, plan: null, models: [] };
    let fail: (e: unknown) => void = () => {};
    backend.handle(
      "codexLoginStart",
      () =>
        new Promise<CodexStatus>((_, reject) => {
          fail = reject;
        }),
    );
    backend.handle("codexLoginUrl", async () => "https://auth.openai.com/oauth/authorize?x=1");
    const cancel = vi.fn(async () => {
      fail(new Error("Sign-in cancelled."));
    });
    backend.handle("codexLoginCancel", cancel);
    const onError = vi.fn();
    renderSection({ onError });
    const card = await screen.findByRole("region", { name: "OpenAI (Codex)" });
    await userEvent.click(
      await within(card).findByRole("button", { name: "Sign in with ChatGPT" }),
    );
    const link = await within(card).findByRole(
      "link",
      { name: "Open the sign-in page" },
      { timeout: 2000 },
    );
    expect(link).toHaveAttribute("href", "https://auth.openai.com/oauth/authorize?x=1");
    await userEvent.click(within(card).getByRole("button", { name: "Cancel" }));
    expect(cancel).toHaveBeenCalled();
    expect(await within(card).findByRole("button", { name: "Sign in with ChatGPT" })).toBeEnabled();
    // A cancel isn't an error.
    expect(onError).not.toHaveBeenCalled();
  });

  it("Recheck asks Codex again, bypassing the cache", async () => {
    renderSection();
    const card = await screen.findByRole("region", { name: "OpenAI (Codex)" });
    await within(card).findByText("Signed in · Plus plan");
    const before = statusCalls;
    await userEvent.click(within(card).getByRole("button", { name: "Recheck" }));
    await vi.waitFor(() => expect(statusCalls).toBe(before + 1));
  });
});

it("sets the model new chats use", async () => {
  const onDefaultModelChange = vi.fn();
  function Host() {
    const [model, setModel] = useState("claude-code||");
    return (
      <ModelsSection
        backend={backend}
        defaultModel={model}
        onDefaultModelChange={(key) => {
          onDefaultModelChange(key);
          setModel(key);
        }}
      />
    );
  }
  render(<Host />);
  await userEvent.click(
    await screen.findByRole("button", { name: "New chats use: Default model" }),
  );
  await userEvent.click(screen.getByRole("menuitemradio", { name: "Claude Sonnet 5.5" }));
  expect(onDefaultModelChange).toHaveBeenCalledWith("claude-code|claude-sonnet-5-5|");
  expect(
    screen.getByRole("button", { name: "New chats use: Claude Sonnet 5.5" }),
  ).toBeInTheDocument();
});

it("hides the new-chat default when the app doesn't offer one", async () => {
  renderSection();
  await screen.findByRole("region", { name: "Claude Code" });
  expect(screen.queryByRole("button", { name: /New chats use/ })).not.toBeInTheDocument();
});
