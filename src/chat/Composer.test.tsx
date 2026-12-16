import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type FakeChatBackend, fakeChatBackend } from "../test/fake-chat-backend";
import { Composer } from "./Composer";
import { buildModelOptions } from "./model-options";
import type { CodexStatus, ConnectionCheck, ConnectionView } from "./types";

function setup(props: Partial<Parameters<typeof Composer>[0]> = {}) {
  const onSend = vi.fn();
  render(
    <Composer
      backend={backend}
      chatId="C1"
      contextPercent={38}
      onSend={onSend}
      modelOptions={buildModelOptions(models, onSignIn)}
      onError={onError}
      {...props}
    />,
  );
  return { onSend, box: screen.getByRole("textbox", { name: "Message the agent" }) };
}

function pasteImage(target: Element, type: string, size: number, name = "shot.png") {
  const file = new File([new Uint8Array(size)], name, { type });
  fireEvent.paste(target, {
    clipboardData: { items: [{ kind: "file", type, getAsFile: () => file }], getData: () => "" },
  });
}

const codex: CodexStatus = {
  installed: true,
  version: "0.169.0",
  signedIn: true,
  plan: "plus",
  models: [
    { id: "gpt-6.2-sol", label: "GPT-6.2-Sol", isDefault: true },
    { id: "gpt-6.2-astra", label: "GPT-6.2-Astra", isDefault: false },
  ],
};

let backend: FakeChatBackend;
let onError: ReturnType<typeof vi.fn<(message: string, error?: unknown) => void>>;
let onSignIn: ReturnType<typeof vi.fn<() => void>>;
let models: {
  codex: CodexStatus | null;
  views: ConnectionView[];
  checks: Record<string, ConnectionCheck>;
};

beforeEach(() => {
  backend = fakeChatBackend();
  onError = vi.fn();
  onSignIn = vi.fn();
  models = { codex, views: [], checks: {} };
});

it("the box's hint defaults to a generic one and an app can set its own", () => {
  setup({ placeholder: "Send a follow-up — @ to add files, folders or Helm notes" });
  expect(screen.getByRole("textbox", { name: "Message the agent" })).toHaveAttribute(
    "placeholder",
    "Send a follow-up — @ to add files, folders or Helm notes",
  );
});

it("Enter sends; Shift+Enter makes a new line", async () => {
  const { onSend, box } = setup();
  expect(box).toHaveAttribute("placeholder", "Send a follow-up");
  await userEvent.type(box, "one{Shift>}{Enter}{/Shift}two");
  expect(box).toHaveValue("one\ntwo");
  await userEvent.type(box, "{Enter}");
  expect(onSend).toHaveBeenCalledWith("one\ntwo", [], {
    model: null,
    mode: "agent",
    connection: null,
  });
  expect(box).toHaveValue("");
});

it("Send is disabled for empty or whitespace and Enter does nothing", async () => {
  const { onSend, box } = setup();
  expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  await userEvent.type(box, "   {Enter}");
  expect(onSend).not.toHaveBeenCalled();
});

it("a fast double Enter sends once", async () => {
  const { onSend, box } = setup();
  await userEvent.type(box, "hi");
  fireEvent.keyDown(box, { key: "Enter" });
  fireEvent.keyDown(box, { key: "Enter" });
  expect(onSend).toHaveBeenCalledTimes(1);
});

it("mode and model pickers pass their values", async () => {
  const { onSend, box } = setup();
  await userEvent.click(screen.getByRole("button", { name: "Mode: Agent" }));
  await userEvent.click(screen.getByRole("menuitemradio", { name: "Plan" }));
  await userEvent.click(screen.getByRole("button", { name: "Model: Default model" }));
  await userEvent.click(screen.getByRole("menuitemradio", { name: "Claude Sonnet 5.5" }));
  expect(screen.getByRole("button", { name: "Model: Claude Sonnet 5.5" })).toBeInTheDocument();
  await userEvent.type(box, "go{Enter}");
  expect(onSend).toHaveBeenCalledWith("go", [], {
    model: "claude-sonnet-5-5",
    mode: "plan",
    connection: null,
  });
});

it("shows the context meter, which opens Usage", async () => {
  const onContextClick = vi.fn();
  setup({ onContextClick });
  await userEvent.click(screen.getByRole("button", { name: "38% context — show usage" }));
  expect(onContextClick).toHaveBeenCalled();
});

it("shows the branch under the chat box", () => {
  setup({ branch: "feat/oauth" });
  expect(screen.getByLabelText("Branch")).toHaveTextContent("feat/oauth");
});

it("shows no branch line outside a git repo", () => {
  setup({ branch: null });
  expect(screen.queryByLabelText("Branch")).not.toBeInTheDocument();
});

it("pasting an image adds a removable thumbnail and allows sending with no text", async () => {
  const { onSend, box } = setup();
  pasteImage(box, "image/png", 100);
  const remove = await screen.findByRole("button", { name: "Remove image 1" });
  expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();
  await userEvent.click(remove);
  expect(screen.queryByRole("button", { name: "Remove image 1" })).not.toBeInTheDocument();
  pasteImage(box, "image/png", 100);
  await screen.findByRole("button", { name: "Remove image 1" });
  fireEvent.keyDown(box, { key: "Enter" });
  expect(onSend).toHaveBeenCalledWith("", [expect.objectContaining({ mediaType: "image/png" })], {
    model: null,
    mode: "agent",
    connection: null,
  });
  expect(backend.calls.find((c) => c.cmd === "attachment_save")?.args).toMatchObject({
    name: "image.png",
    chatId: "C1",
  });
  expect(screen.queryByRole("button", { name: "Remove image 1" })).not.toBeInTheDocument();
});

it("rejects a 6 MB image and a BMP with a toast naming the limit", async () => {
  const { box } = setup();
  pasteImage(box, "image/png", 6 * 1024 * 1024);
  pasteImage(box, "image/bmp", 10, "x.bmp");
  const messages = onError.mock.calls.map((c) => String(c[0]));
  expect(messages.some((m) => m.includes("5 MB"))).toBe(true);
  expect(messages.some((m) => m.includes("PNG, JPEG, GIF or WebP"))).toBe(true);
  expect(screen.queryByRole("button", { name: /Remove image/ })).not.toBeInTheDocument();
});

it("rejects a 21st image", async () => {
  const { box } = setup();
  for (let i = 0; i < 21; i++) pasteImage(box, "image/png", 10);
  await screen.findByRole("button", { name: "Remove image 20" });
  expect(screen.queryByRole("button", { name: "Remove image 21" })).not.toBeInTheDocument();
  expect(onError.mock.calls.some((c) => String(c[0]).includes("20 images"))).toBe(true);
});

it("pasting plain text still pastes text", async () => {
  const { box } = setup();
  box.focus();
  await userEvent.paste("hello");
  expect(box).toHaveValue("hello");
});

it("the attach button opens a picker and dropped image files attach", async () => {
  setup();
  const input = screen.getByLabelText("Attach images") as HTMLInputElement;
  expect(input).toHaveAttribute("accept", "image/png,image/jpeg,image/gif,image/webp");
  await userEvent.upload(input, new File([new Uint8Array(10)], "a.png", { type: "image/png" }));
  await screen.findByRole("button", { name: "Remove image 1" });
  const zone = screen.getByRole("group", { name: "Composer" });
  fireEvent.drop(zone, {
    dataTransfer: { files: [new File([new Uint8Array(10)], "b.png", { type: "image/png" })] },
  });
  await screen.findByRole("button", { name: "Remove image 2" });
});

it("picker menus have a solid background and mark the current choice", async () => {
  setup();
  await userEvent.click(screen.getByRole("button", { name: "Mode: Agent" }));
  const menu = screen.getByRole("menu");
  expect(menu).toHaveClass("bg-base-200");
  expect(screen.getByRole("menuitemradio", { name: "Agent" })).toHaveAttribute(
    "aria-checked",
    "true",
  );
});

describe("slash menu", () => {
  const slash = [
    { name: "compact", kind: "command" as const },
    { name: "code-review", kind: "command" as const },
    { name: "helm-notes", kind: "skill" as const },
  ];
  function setupSlash() {
    const onSend = vi.fn();
    render(
      <Composer
        backend={backend}
        chatId="C1"
        contextPercent={null}
        onSend={onSend}
        slashItems={slash}
        modelOptions={buildModelOptions(models)}
      />,
    );
    return { onSend, box: screen.getByRole("textbox", { name: "Message the agent" }) };
  }

  it("typing / at the start lists commands and skills", async () => {
    const { box } = setupSlash();
    await userEvent.type(box, "/");
    const list = screen.getByRole("listbox", { name: "Commands" });
    expect(
      within(list)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["/compactcommand", "/code-reviewcommand", "/helm-notesskill"]);
  });

  it("typing narrows the list; Enter picks instead of sending", async () => {
    const { box, onSend } = setupSlash();
    await userEvent.type(box, "/cod");
    expect(screen.getAllByRole("option")).toHaveLength(1);
    await userEvent.keyboard("{Enter}");
    expect(box).toHaveValue("/code-review ");
    expect(onSend).not.toHaveBeenCalled();
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("arrow keys move the selection and Tab picks", async () => {
    const { box } = setupSlash();
    await userEvent.type(box, "/");
    await userEvent.keyboard("{ArrowDown}{ArrowDown}");
    expect(screen.getAllByRole("option")[2]).toHaveAttribute("aria-selected", "true");
    await userEvent.keyboard("{Tab}");
    expect(box).toHaveValue("/helm-notes ");
  });

  it("Escape closes the menu and Enter then sends", async () => {
    const { box, onSend } = setupSlash();
    await userEvent.type(box, "/compact");
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    await userEvent.keyboard("{Enter}");
    expect(onSend).toHaveBeenCalledWith("/compact", [], {
      model: null,
      mode: "agent",
      connection: null,
    });
  });

  it("clicking an option picks it", async () => {
    const { box } = setupSlash();
    await userEvent.type(box, "/");
    await userEvent.click(screen.getByRole("option", { name: /helm-notes/ }));
    expect(box).toHaveValue("/helm-notes ");
  });

  it("no menu for a / that isn't at the start, or after a space", async () => {
    const { box } = setupSlash();
    await userEvent.type(box, "see /tmp");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    await userEvent.clear(box);
    await userEvent.type(box, "/compact now");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });
});

describe("model families", () => {
  it("the model menu groups Claude and OpenAI models", async () => {
    setup({ runtime: "claude-code", locked: false });
    await userEvent.click(screen.getByRole("button", { name: "Model: Default model" }));
    const menu = screen.getByRole("menu");
    expect(within(menu).getByText("Claude")).toBeInTheDocument();
    expect(within(menu).getByText("OpenAI")).toBeInTheDocument();
    expect(within(menu).getByRole("menuitemradio", { name: "GPT-6.2-Astra" })).toBeInTheDocument();
    expect(
      within(menu).getByRole("menuitemradio", { name: "Claude Opus 5.5" }),
    ).toBeInTheDocument();
  });

  it("choosing an OpenAI model in an empty chat switches it to OpenAI", async () => {
    const onRuntimeChange = vi.fn();
    const { onSend, box } = setup({ runtime: "claude-code", locked: false, onRuntimeChange });
    await userEvent.click(screen.getByRole("button", { name: "Model: Default model" }));
    await userEvent.click(screen.getByRole("menuitemradio", { name: "GPT-6.2-Astra" }));
    expect(onRuntimeChange).toHaveBeenCalledWith("codex");
    await userEvent.type(box, "go{Enter}");
    expect(onSend).toHaveBeenCalledWith("go", [], {
      model: "gpt-6.2-astra",
      mode: "agent",
      connection: null,
    });
  });

  it("a chat that has started only offers its own family's models", async () => {
    setup({ runtime: "codex", locked: true });
    await userEvent.click(screen.getByRole("button", { name: "Model: Default (GPT-6.2-Sol)" }));
    const menu = screen.getByRole("menu");
    expect(within(menu).queryByText("Claude")).not.toBeInTheDocument();
    expect(
      within(menu).queryByRole("menuitemradio", { name: "Claude Opus 5.5" }),
    ).not.toBeInTheDocument();
    expect(within(menu).getByRole("menuitemradio", { name: "GPT-6.2-Astra" })).toBeInTheDocument();
  });

  it("signed out of ChatGPT, the OpenAI group offers sign-in in Settings", async () => {
    models.codex = { ...codex, signedIn: false, models: [] };
    setup({ runtime: "claude-code", locked: false });
    await userEvent.click(screen.getByRole("button", { name: "Model: Default model" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Sign in with ChatGPT…" }));
    expect(onSignIn).toHaveBeenCalled();
  });
});

describe("model connections", () => {
  const view = (
    id: string,
    name: string,
    style: "anthropic" | "openai",
    models: string[] = [],
  ): ConnectionView => ({
    connection: {
      id,
      name,
      style,
      baseUrl: "https://ep.test",
      signIn: "none" as const,
      models: models.map((m) => ({ id: m, label: m.toUpperCase(), contextWindow: null })),
      preset: null,
    },
    hasKey: false,
  });

  it("each connection is a group named for its agent", async () => {
    models = {
      codex,
      views: [view("gw", "Work gateway", "anthropic"), view("xai", "xAI", "openai", ["grok-5"])],
      checks: {
        gw: {
          reachable: true,
          models: [{ id: "claude-opus-5-5", label: "Claude Opus 5.5", contextWindow: null }],
          error: null,
        },
      },
    };
    setup();
    await userEvent.click(screen.getByRole("button", { name: "Model: Default model" }));
    const menu = screen.getByRole("menu");
    expect(within(menu).getByText("Work gateway · Claude Code")).toBeInTheDocument();
    expect(within(menu).getAllByRole("menuitemradio", { name: "Claude Opus 5.5" })).toHaveLength(2);
    expect(within(menu).getByText("xAI · Codex")).toBeInTheDocument();
    expect(within(menu).getByRole("menuitemradio", { name: "GROK-5" })).toBeInTheDocument();
  });

  it("chosen models replace the endpoint's full list", async () => {
    models = {
      codex,
      views: [view("or", "OpenRouter", "anthropic", ["x-ai/grok-5"])],
      checks: {
        or: {
          reachable: true,
          models: [{ id: "other/model", label: "Other", contextWindow: null }],
          error: null,
        },
      },
    };
    setup();
    await userEvent.click(screen.getByRole("button", { name: "Model: Default model" }));
    const menu = screen.getByRole("menu");
    expect(within(menu).getByRole("menuitemradio", { name: "X-AI/GROK-5" })).toBeInTheDocument();
    expect(within(menu).queryByRole("menuitemradio", { name: "Other" })).not.toBeInTheDocument();
  });

  it("choosing a connection's model sends it with that connection", async () => {
    models.views = [view("gw", "Gateway", "anthropic", ["claude-opus-5-5"])];
    const { onSend, box } = setup();
    await userEvent.click(screen.getByRole("button", { name: "Model: Default model" }));
    await userEvent.click(
      within(screen.getByRole("menu")).getByRole("menuitemradio", { name: "CLAUDE-OPUS-5-5" }),
    );
    await userEvent.type(box, "go{Enter}");
    expect(onSend).toHaveBeenCalledWith("go", [], {
      model: "claude-opus-5-5",
      mode: "agent",
      connection: "gw",
    });
  });

  it("a started OpenAI chat shows only OpenAI and Codex connections", async () => {
    models.views = [
      view("gw", "Gateway", "anthropic", ["c1"]),
      view("xai", "xAI", "openai", ["g1"]),
    ];
    setup({ runtime: "codex", locked: true });
    await userEvent.click(screen.getByRole("button", { name: "Model: Default (GPT-6.2-Sol)" }));
    const menu = screen.getByRole("menu");
    expect(within(menu).queryByText("Gateway · Claude Code")).not.toBeInTheDocument();
    expect(within(menu).getByText("xAI · Codex")).toBeInTheDocument();
  });

  it("starts on the initial choice", async () => {
    models.views = [view("gw", "Gateway", "anthropic", ["m1"])];
    const { onSend, box } = setup({
      initialChoice: { runtime: "claude-code", model: "m1", connection: "gw" },
    });
    expect(screen.getByRole("button", { name: "Model: M1" })).toBeInTheDocument();
    await userEvent.type(box, "go{Enter}");
    expect(onSend).toHaveBeenCalledWith("go", [], { model: "m1", mode: "agent", connection: "gw" });
  });
});

it("a JPEG is saved under a .jpg name so the engine can tell its type", async () => {
  const { box } = setup();
  pasteImage(box, "image/jpeg", 10, "photo.jpeg");
  await screen.findByRole("button", { name: "Remove image 1" });
  expect(backend.calls.find((c) => c.cmd === "attachment_save")?.args.name).toBe("image.jpg");
});

it("a failed save reports the error and frees the slot", async () => {
  backend.handle("attachmentSave", () => Promise.reject(new Error("disk full")));
  const { box } = setup();
  pasteImage(box, "image/png", 10);
  await vi.waitFor(() =>
    expect(onError).toHaveBeenCalledWith("Couldn't attach the image", expect.any(Error)),
  );
  expect(screen.queryByRole("button", { name: /Remove image/ })).not.toBeInTheDocument();
});

describe("a send that fails or waits", () => {
  function deferredSaves() {
    const waiting: ((a: {
      path: string;
      mediaType: string;
      width: number;
      height: number;
    }) => void)[] = [];
    backend.handle(
      "attachmentSave",
      () =>
        new Promise((resolve) => {
          waiting.push(resolve);
        }),
    );
    return (path: string) =>
      act(async () => {
        waiting.shift()?.({ path, mediaType: "image/png", width: 4, height: 4 });
      });
  }

  it("rejected send restores text and images", async () => {
    const onSend = vi.fn(() => Promise.reject(new Error("offline")));
    const { box } = setup({ onSend });
    pasteImage(box, "image/png", 10);
    await screen.findByRole("button", { name: "Remove image 1" });
    await userEvent.type(box, "keep me{Enter}");
    expect(onSend).toHaveBeenCalledTimes(1);
    expect(await screen.findByRole("button", { name: "Remove image 1" })).toBeInTheDocument();
    expect(box).toHaveValue("keep me");
  });

  it("a rejected send keeps what was typed since", async () => {
    let reject: (e: Error) => void = () => {};
    const onSend = vi.fn(
      () =>
        new Promise<void>((_, r) => {
          reject = r;
        }),
    );
    const { box } = setup({ onSend });
    await userEvent.type(box, "first{Enter}");
    expect(box).toHaveValue("");
    await userEvent.type(box, "second");
    await act(async () => reject(new Error("offline")));
    expect(box).toHaveValue("second");
  });

  it("send while an attachment is saving includes it", async () => {
    const finish = deferredSaves();
    const { onSend, box } = setup();
    pasteImage(box, "image/png", 10);
    // Send can act while the image saves: it waits for the save.
    expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();
    await userEvent.type(box, "with picture{Enter}");
    expect(box).toHaveValue("");
    expect(onSend).not.toHaveBeenCalled();
    await finish("/data/late.png");
    expect(onSend).toHaveBeenCalledWith(
      "with picture",
      [expect.objectContaining({ path: "/data/late.png" })],
      expect.anything(),
    );
  });

  it("a send waiting on an image save isn't overtaken by the next send", async () => {
    const finish = deferredSaves();
    const { onSend, box } = setup();
    pasteImage(box, "image/png", 10);
    await userEvent.type(box, "first{Enter}");
    await userEvent.type(box, "second{Enter}");
    expect(onSend).not.toHaveBeenCalled();
    await finish("/data/late.png");
    await vi.waitFor(() => expect(onSend).toHaveBeenCalledTimes(2));
    expect(onSend.mock.calls.map((c) => c[0])).toEqual(["first", "second"]);
  });

  it("a restored draft keeps the newer images and drops the oldest restored ones", async () => {
    let reject: (e: Error) => void = () => {};
    const onSend = vi.fn(
      () =>
        new Promise<void>((_, r) => {
          reject = r;
        }),
    );
    const { box } = setup({ onSend });
    for (let i = 0; i < 15; i++) pasteImage(box, "image/png", 10);
    await screen.findByRole("button", { name: "Remove image 15" });
    fireEvent.keyDown(box, { key: "Enter" });
    const sent = (onSend.mock.calls[0] as unknown[])[1] as { path: string }[];
    for (let i = 0; i < 15; i++) pasteImage(box, "image/png", 10);
    await screen.findByRole("button", { name: "Remove image 15" });
    const newer = Array.from(document.querySelectorAll("img")).map((img) =>
      img.getAttribute("src"),
    );
    await act(async () => reject(new Error("offline")));
    const shown = Array.from(document.querySelectorAll("img")).map((img) =>
      img.getAttribute("src"),
    );
    expect(shown).toHaveLength(20);
    // The user's 15 newer images come first; only the 5 newest restored ones fit.
    expect(shown.slice(0, 15)).toEqual(newer);
    expect(shown.slice(15)).toEqual(sent.slice(10).map((a) => backend.fileUrl(a.path)));
    expect(onError).toHaveBeenCalledWith(expect.stringMatching(/at most 20/));
  });

  it("stale save completion does not attach to the next draft", async () => {
    const finish = deferredSaves();
    const { onSend, box } = setup();
    pasteImage(box, "image/png", 10);
    await userEvent.type(box, "one{Enter}");
    await userEvent.type(box, "two");
    await finish("/data/late.png");
    expect(screen.queryByRole("button", { name: /Remove image/ })).not.toBeInTheDocument();
    await userEvent.type(box, "{Enter}");
    expect(onSend).toHaveBeenLastCalledWith("two", [], expect.anything());
  });
});

describe("box size", () => {
  it("starts five lines tall and grows with the text up to ten lines, then scrolls", () => {
    const { box } = setup();
    expect(box).toHaveAttribute("rows", "5");
    expect(box.className).toContain("min-h-[calc(5lh_+_0.5rem)]");
    expect(box.className).toContain("max-h-[calc(10lh_+_0.5rem)]");
    Object.defineProperty(box, "scrollHeight", { configurable: true, value: 180 });
    fireEvent.change(box, { target: { value: "one\ntwo\nthree\nfour\nfive\nsix\nseven" } });
    expect((box as HTMLTextAreaElement).style.height).toBe("180px");
  });
});
