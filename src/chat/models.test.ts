import { chatFixture as chat } from "../test/fake-chat-backend";
import { choiceKey, parseChoice, resolveChoice, toSendOptions } from "./models";

it("choice keys round-trip, and junk or legacy values parse sensibly", () => {
  const c = { runtime: "codex" as const, model: "grok-5", connection: "xai" };
  expect(choiceKey(c)).toBe("codex|grok-5|xai");
  expect(parseChoice("codex|grok-5|xai")).toEqual(c);
  expect(parseChoice("claude-code||")).toEqual({
    runtime: "claude-code",
    model: null,
    connection: null,
  });
  expect(parseChoice("codex")).toEqual({ runtime: "codex", model: null, connection: null });
  expect(parseChoice("bogus|x|y")).toBeNull();
  expect(parseChoice(null)).toBeNull();
});

it("a chat's saved choice wins", () => {
  const c = chat({ runtime: "claude-code", model: "m1", connection: "gw" });
  expect(resolveChoice(c, "codex|gpt||", "claude-code||")).toEqual({
    runtime: "claude-code",
    model: "m1",
    connection: "gw",
  });
});

it("then the workspace override, then the app default, if they match the chat's agent", () => {
  const fresh = chat({ runtime: "claude-code" });
  expect(resolveChoice(fresh, "claude-code|m2|gw", "claude-code||")).toEqual({
    runtime: "claude-code",
    model: "m2",
    connection: "gw",
  });
  expect(resolveChoice(fresh, null, "claude-code|m3|")).toEqual({
    runtime: "claude-code",
    model: "m3",
    connection: null,
  });
  // A Codex default doesn't apply to a Claude chat.
  expect(resolveChoice(fresh, "codex|gpt|", "codex||")).toEqual({
    runtime: "claude-code",
    model: null,
    connection: null,
  });
  expect(resolveChoice(undefined, null, "codex|gpt|")).toEqual({
    runtime: "codex",
    model: "gpt",
    connection: null,
  });
});

it("turns a choice into send options", () => {
  expect(toSendOptions({ runtime: "codex", model: "g", connection: "x" }, "ask")).toEqual({
    model: "g",
    mode: "ask",
    connection: "x",
  });
});
