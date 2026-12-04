// Ported from Forge's ConnectionsCard.test.tsx, on the fake chat backend.
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type FakeChatBackend, fakeChatBackend } from "../../test/fake-chat-backend";
import { buildModelOptions, modelSources } from "../model-options";
import type { ConnectionCheck, ConnectionDraft, ConnectionView } from "../types";
import { ConnectionsCard } from "./ConnectionsCard";

const listing: ConnectionCheck = {
  reachable: true,
  models: [
    { id: "x-ai/grok-5", label: "xAI: Grok 5", contextWindow: 256000 },
    { id: "google/gemini-3-pro", label: "Google: Gemini 3 Pro", contextWindow: 1048576 },
    { id: "meta/llama-5", label: "Meta: Llama 5", contextWindow: null },
  ],
  error: null,
};

const saved = (
  over: Partial<ConnectionView["connection"]> = {},
  hasKey = true,
): ConnectionView => ({
  connection: {
    id: "or1",
    name: "OpenRouter",
    style: "anthropic",
    baseUrl: "https://openrouter.ai/api",
    signIn: "bearer",
    models: [{ id: "x-ai/grok-5", label: "xAI: Grok 5", contextWindow: 256000 }],
    preset: "openrouter",
    ...over,
  },
  hasKey,
});

let backend: FakeChatBackend;
let test: ReturnType<typeof vi.fn<(draft: ConnectionDraft) => Promise<ConnectionCheck>>>;

beforeEach(() => {
  backend = fakeChatBackend();
  test = vi.fn(async () => listing);
  backend.handle("connectionTest", test);
});

function renderCard(onError = vi.fn()) {
  render(<ConnectionsCard backend={backend} onError={onError} />);
  return onError;
}

async function addOpenRouter() {
  const onError = renderCard();
  await userEvent.click(await screen.findByRole("button", { name: "Add connection" }));
  await userEvent.click(screen.getByRole("button", { name: "Provider: Choose…" }));
  await userEvent.click(screen.getByRole("menuitemradio", { name: "OpenRouter" }));
  return onError;
}

it("a preset fills in the name, address and sign-in", async () => {
  await addOpenRouter();
  expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("OpenRouter");
  expect(screen.getByRole("textbox", { name: "Address" })).toHaveValue("https://openrouter.ai/api");
  expect(screen.getByRole("button", { name: "Sign-in: Bearer token" })).toBeInTheDocument();
  expect(screen.getByText(/Runs in Claude chats/)).toBeInTheDocument();
});

it("Test lists the endpoint's models and the filter narrows them", async () => {
  await addOpenRouter();
  await userEvent.type(screen.getByLabelText("API key"), "sk-or-1");
  await userEvent.click(screen.getByRole("button", { name: "Test" }));
  expect(await screen.findByText("Reachable · 3 models")).toBeInTheDocument();
  expect(test).toHaveBeenCalledWith({
    id: null,
    style: "anthropic",
    baseUrl: "https://openrouter.ai/api",
    signIn: "bearer",
    key: "sk-or-1",
  });
  await userEvent.type(screen.getByRole("textbox", { name: "Filter models" }), "gem");
  const list = screen.getByRole("group", { name: "Models to offer" });
  expect(within(list).getAllByRole("checkbox")).toHaveLength(1);
  expect(within(list).getByRole("checkbox", { name: "Google: Gemini 3 Pro" })).toBeInTheDocument();
});

it("Save sends the chosen models and the typed key", async () => {
  const save = vi.fn(async (connection: ConnectionView["connection"]) => ({
    connection: { ...connection, id: "new1" },
    hasKey: true,
  }));
  backend.handle("connectionSave", save);
  await addOpenRouter();
  await userEvent.type(screen.getByLabelText("API key"), "sk-or-1");
  await userEvent.click(screen.getByRole("button", { name: "Test" }));
  await userEvent.click(await screen.findByRole("checkbox", { name: "xAI: Grok 5" }));
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(save).toHaveBeenCalledWith(
    {
      id: "",
      name: "OpenRouter",
      style: "anthropic",
      baseUrl: "https://openrouter.ai/api",
      signIn: "bearer",
      models: [{ id: "x-ai/grok-5", label: "xAI: Grok 5", contextWindow: 256000 }],
      preset: "openrouter",
    },
    "sk-or-1",
  );
  expect(await screen.findByText("OpenRouter")).toBeInTheDocument();
});

it("a saved connection's models reach every model picker", async () => {
  backend.handle("connectionSave", async (connection) => ({
    connection: { ...connection, id: "new1" },
    hasKey: true,
  }));
  await addOpenRouter();
  await userEvent.click(screen.getByRole("button", { name: "Test" }));
  await userEvent.click(await screen.findByRole("checkbox", { name: "xAI: Grok 5" }));
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  await screen.findByText("OpenRouter");
  const options = buildModelOptions(modelSources(backend).getState());
  expect(options.find((o) => o.label === "xAI: Grok 5")).toMatchObject({
    group: "OpenRouter · Claude Code",
    value: "claude-code|x-ai/grok-5|new1",
  });
});

it("a model ID can be added by hand with a context window", async () => {
  const save = vi.fn(async (connection: ConnectionView["connection"], _key?: string | null) => ({
    connection,
    hasKey: false,
  }));
  backend.handle("connectionSave", save);
  renderCard();
  await userEvent.click(await screen.findByRole("button", { name: "Add connection" }));
  await userEvent.click(screen.getByRole("button", { name: "Provider: Choose…" }));
  await userEvent.click(screen.getByRole("menuitemradio", { name: "LM Studio" }));
  await userEvent.type(screen.getByRole("textbox", { name: "Model ID" }), "qwen3-coder-30b");
  await userEvent.type(
    screen.getByRole("spinbutton", { name: "Context window (tokens)" }),
    "131072",
  );
  await userEvent.click(screen.getByRole("button", { name: "Add model" }));
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(save.mock.calls[0][0].models).toEqual([
    { id: "qwen3-coder-30b", label: "qwen3-coder-30b", contextWindow: 131072 },
  ]);
  expect(save.mock.calls[0][1]).toBeNull();
});

it("rows show the agent and status; a saved key is never shown", async () => {
  backend.handle("connectionsList", async () => [saved()]);
  renderCard();
  const row = await screen.findByRole("listitem", { name: "OpenRouter" });
  expect(within(row).getByText("via Claude Code")).toBeInTheDocument();
  expect(await within(row).findByText("Reachable · 3 models")).toBeInTheDocument();
  await userEvent.click(within(row).getByRole("button", { name: "Edit" }));
  const key = screen.getByLabelText("API key");
  expect(key).toHaveValue("");
  expect(key).toHaveAttribute("placeholder", "Saved in Keychain");
  expect(screen.getByRole("checkbox", { name: "xAI: Grok 5" })).toBeChecked();
});

it("a built-in connection is marked, has no Edit, and lists its models", async () => {
  backend.handle("connectionsList", async () => [
    {
      ...saved(
        {
          id: "app-gateway",
          name: "App gateway",
          baseUrl: "http://localhost:4000/anthropic",
          signIn: "none",
          models: [],
          preset: null,
        },
        false,
      ),
      builtin: true,
    },
    saved(),
  ]);
  renderCard();
  const row = await screen.findByRole("listitem", { name: "App gateway" });
  expect(within(row).getByText("Built in")).toBeInTheDocument();
  expect(await within(row).findByText("Reachable · 3 models")).toBeInTheDocument();
  expect(within(row).queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
  const other = screen.getByRole("listitem", { name: "OpenRouter" });
  expect(within(other).queryByText("Built in")).not.toBeInTheDocument();
  expect(within(other).getByRole("button", { name: "Edit" })).toBeInTheDocument();
});

it("an unreachable built-in connection shows why, and no picker offers it", async () => {
  backend.handle("connectionsList", async () => [
    {
      ...saved({ id: "app-gateway", name: "App gateway", signIn: "none", models: [] }, false),
      builtin: true,
    },
  ]);
  backend.handle("connectionTest", async () => ({
    reachable: false,
    models: [],
    error: "Couldn't reach http://localhost:4000/anthropic. Check that it's running.",
  }));
  renderCard();
  const row = await screen.findByRole("listitem", { name: "App gateway" });
  expect(await within(row).findByText(/Check that it's running/)).toBeInTheDocument();
  const options = buildModelOptions(modelSources(backend).getState());
  expect(options.some((o) => o.value.endsWith("|app-gateway"))).toBe(false);
});

it("an unreachable connection shows its error", async () => {
  backend.handle("connectionsList", async () => [saved()]);
  backend.handle("connectionTest", async () => ({
    reachable: false,
    models: [],
    error: "Couldn't reach it.",
  }));
  renderCard();
  expect(await screen.findByText("Couldn't reach it.")).toBeInTheDocument();
});

it("Delete asks first, then removes the connection", async () => {
  backend.handle("connectionsList", async () => [saved()]);
  const remove = vi.fn(async () => {});
  backend.handle("connectionDelete", remove);
  renderCard();
  const row = await screen.findByRole("listitem", { name: "OpenRouter" });
  await userEvent.click(within(row).getByRole("button", { name: "Edit" }));
  await userEvent.click(screen.getByRole("button", { name: "Delete" }));
  expect(remove).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "Delete OpenRouter" }));
  expect(remove).toHaveBeenCalledWith("or1");
  expect(screen.queryByRole("listitem", { name: "OpenRouter" })).not.toBeInTheDocument();
});

it("a failed save is reported and keeps the form open", async () => {
  backend.handle("connectionSave", async () => {
    throw new Error("Keychain locked");
  });
  const onError = await addOpenRouter();
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  await vi.waitFor(() =>
    expect(onError).toHaveBeenCalledWith("Couldn't save the connection", expect.any(Error)),
  );
  expect(screen.getByRole("textbox", { name: "Name" })).toBeInTheDocument();
});
