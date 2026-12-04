import { renderHook, waitFor } from "@testing-library/react";
import { fakeChatBackend } from "../test/fake-chat-backend";
import {
  buildModelOptions,
  modelSources,
  optionsFor,
  SIGN_IN,
  useModelOptions,
} from "./model-options";

const signedIn = {
  installed: true,
  version: "1",
  signedIn: true,
  plan: "plus",
  models: [{ id: "gpt-6.2-sol", label: "GPT-6.2-Sol", isDefault: true }],
};

it("loads Codex and the connections once per backend, checking each connection", async () => {
  const backend = fakeChatBackend();
  const status = await backend.agentsStatus();
  backend.handle("agentsStatus", async () => ({ ...status, codex: signedIn }));
  let lists = 0;
  backend.handle("connectionsList", async () => {
    lists += 1;
    return [
      {
        connection: {
          id: "gw",
          name: "Gateway",
          style: "anthropic",
          baseUrl: "https://gw.test",
          signIn: "none",
          models: [],
          preset: null,
        },
        hasKey: false,
      },
    ];
  });
  backend.handle("connectionTest", async () => ({
    reachable: true,
    models: [{ id: "m1", label: "M1", contextWindow: null }],
    error: null,
  }));
  const first = renderHook(() => useModelOptions(backend));
  await waitFor(() =>
    expect(first.result.current.map((o) => o.label)).toEqual(
      expect.arrayContaining(["GPT-6.2-Sol", "M1"]),
    ),
  );
  const m1 = first.result.current.find((o) => o.label === "M1");
  expect(m1).toMatchObject({ group: "Gateway · Claude Code", value: "claude-code|m1|gw" });
  renderHook(() => useModelOptions(backend));
  expect(lists).toBe(1);
});

it("reports a failed status check", async () => {
  const backend = fakeChatBackend();
  backend.handle("agentsStatus", () => Promise.reject(new Error("no codex")));
  const onError = vi.fn();
  renderHook(() => useModelOptions(backend, { onError }));
  await waitFor(() =>
    expect(onError).toHaveBeenCalledWith("Couldn't check Codex", expect.any(Error)),
  );
});

it("update replaces the sources (after a sign-in)", async () => {
  const backend = fakeChatBackend();
  const { result } = renderHook(() => useModelOptions(backend));
  await waitFor(() => expect(result.current.some((o) => o.value === SIGN_IN)).toBe(true));
  modelSources(backend).update({ codex: signedIn });
  await waitFor(() => expect(result.current.some((o) => o.label === "GPT-6.2-Sol")).toBe(true));
});

it("optionsFor keeps one agent's options", () => {
  const all = buildModelOptions({ codex: signedIn, views: [], checks: {} });
  expect(optionsFor(all, "codex").every((o) => o.group === "OpenAI")).toBe(true);
  expect(optionsFor(all, "claude-code").every((o) => o.group === "Claude")).toBe(true);
  expect(optionsFor(all)).toHaveLength(all.length);
});

it("a failed startup load is retried by the next load", async () => {
  const backend = fakeChatBackend();
  const status = await backend.agentsStatus();
  let fail = true;
  backend.handle("agentsStatus", async () => {
    if (fail) throw new Error("starting up");
    return { ...status, codex: signedIn };
  });
  backend.handle("connectionsList", async () => {
    if (fail) throw new Error("starting up");
    return [];
  });
  const source = modelSources(backend);
  await source.load();
  expect(source.getState().codex).toBeNull();
  fail = false;
  await source.load();
  expect(source.getState().codex).toEqual(signedIn);
});

it("a successful load isn't repeated", async () => {
  const backend = fakeChatBackend();
  let calls = 0;
  const status = await backend.agentsStatus();
  backend.handle("agentsStatus", async () => {
    calls += 1;
    return status;
  });
  const source = modelSources(backend);
  await source.load();
  await source.load();
  expect(calls).toBe(1);
});
