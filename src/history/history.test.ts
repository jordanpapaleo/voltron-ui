import { act, renderHook } from "@testing-library/react";
import { createHistory, useHistory } from "./history";

type Place = { view: string; id?: string };

it("starts on the initial entry with nowhere to go", () => {
  const h = createHistory<Place>({ initial: { view: "home" } });
  expect(h.getState()).toEqual({
    entries: [{ view: "home" }],
    index: 0,
    current: { view: "home" },
    canBack: false,
    canForward: false,
  });
});

it("push adds a step; back and forward move through the steps", () => {
  const h = createHistory<string>({ initial: "a" });
  expect(h.push("b")).toBe(true);
  h.push("c");
  expect(h.getState()).toMatchObject({ entries: ["a", "b", "c"], index: 2, current: "c" });
  expect(h.back()).toBe(true);
  expect(h.getState()).toMatchObject({ current: "b", canBack: true, canForward: true });
  h.back();
  expect(h.getState()).toMatchObject({ current: "a", canBack: false, canForward: true });
  expect(h.back()).toBe(false);
  expect(h.getState().index).toBe(0);
  expect(h.forward()).toBe(true);
  h.forward();
  expect(h.getState()).toMatchObject({ current: "c", canForward: false });
  expect(h.forward()).toBe(false);
});

it("pushing after going back drops the forward steps", () => {
  const h = createHistory<string>({ initial: "a" });
  h.push("b");
  h.push("c");
  h.back();
  h.back();
  h.push("d");
  expect(h.getState()).toMatchObject({ entries: ["a", "d"], index: 1, canForward: false });
});

it("revisiting the current place does nothing (structural equality by default)", () => {
  const h = createHistory<Place>({ initial: { view: "home" } });
  const listener = vi.fn();
  h.subscribe(listener);
  expect(h.push({ view: "home" })).toBe(false);
  expect(h.getState().entries).toHaveLength(1);
  expect(listener).not.toHaveBeenCalled();
  h.push({ view: "chat", id: "1" });
  h.push({ view: "chat", id: "1" });
  expect(h.getState().entries).toHaveLength(2);
});

it("uses a custom `same` to dedupe", () => {
  const h = createHistory<Place>({ initial: { view: "home" }, same: (a, b) => a.view === b.view });
  expect(h.push({ view: "home", id: "x" })).toBe(false);
  expect(h.getState().entries).toEqual([{ view: "home" }]);
});

it("only compares against the current step, so a place can recur in history", () => {
  const h = createHistory<string>({ initial: "a" });
  h.push("b");
  h.push("a");
  expect(h.getState().entries).toEqual(["a", "b", "a"]);
});

it("caps history at `max`, dropping the oldest steps (default 100)", () => {
  const h = createHistory<number>({ initial: 0, max: 3 });
  for (let i = 1; i <= 5; i++) h.push(i);
  expect(h.getState()).toMatchObject({ entries: [3, 4, 5], index: 2 });

  const d = createHistory<number>({ initial: 0 });
  for (let i = 1; i <= 150; i++) d.push(i);
  expect(d.getState().entries).toHaveLength(100);
  expect(d.getState().entries[0]).toBe(51);
  expect(d.getState().current).toBe(150);
});

it("replace swaps the current step without adding one or dropping forward steps", () => {
  const h = createHistory<string>({ initial: "a" });
  h.push("b");
  h.push("c");
  h.back();
  h.replace("B");
  expect(h.getState()).toMatchObject({ entries: ["a", "B", "c"], index: 1, current: "B" });
  const listener = vi.fn();
  h.subscribe(listener);
  h.replace("B");
  expect(listener).not.toHaveBeenCalled();
});

it("reset starts a fresh history at one entry", () => {
  const h = createHistory<string>({ initial: "a" });
  h.push("b");
  h.reset("z");
  expect(h.getState()).toEqual({
    entries: ["z"],
    index: 0,
    current: "z",
    canBack: false,
    canForward: false,
  });
});

it("notifies subscribers on change and stops after unsubscribe; snapshots are stable", () => {
  const h = createHistory<string>({ initial: "a" });
  const listener = vi.fn();
  const off = h.subscribe(listener);
  const before = h.getState();
  expect(h.getState()).toBe(before);
  h.push("b");
  expect(listener).toHaveBeenCalledTimes(1);
  expect(h.getState()).not.toBe(before);
  h.back();
  h.back(); // no-op at the start
  expect(listener).toHaveBeenCalledTimes(2);
  off();
  h.forward();
  expect(listener).toHaveBeenCalledTimes(2);
});

it("rejects a max below 1", () => {
  expect(() => createHistory({ initial: "a", max: 0 })).toThrow();
});

it("useHistory re-renders with the state, or a selected slice", () => {
  const h = createHistory<string>({ initial: "a" });
  const { result } = renderHook(() => useHistory(h));
  const { result: current } = renderHook(() => useHistory(h, (s) => s.current));
  expect(result.current.current).toBe("a");
  act(() => {
    h.push("b");
  });
  expect(result.current).toMatchObject({ current: "b", canBack: true });
  expect(current.current).toBe("b");
});

it("reset does not notify when history is already just that entry", () => {
  const h = createHistory<{ view: string }>({ initial: { view: "home" } });
  const listener = vi.fn();
  h.subscribe(listener);
  const before = h.getState();
  h.reset({ view: "home" });
  expect(listener).not.toHaveBeenCalled();
  expect(h.getState()).toBe(before);
  h.push({ view: "a" });
  h.back(); // current is home again, but a forward step exists
  h.reset({ view: "home" });
  expect(listener).toHaveBeenCalledTimes(3);
  expect(h.getState().entries).toEqual([{ view: "home" }]);
});

describe("canLeave", () => {
  it("a synchronous no keeps the current place for push, back and forward", () => {
    let ok = true;
    const canLeave = vi.fn(() => ok);
    const h = createHistory<string>({ initial: "a", canLeave });
    expect(h.push("b")).toBe(true);
    expect(canLeave).toHaveBeenLastCalledWith("a", "b");
    ok = false;
    expect(h.push("c")).toBe(false);
    expect(h.back()).toBe(false);
    expect(h.getState()).toMatchObject({ current: "b", entries: ["a", "b"] });
    ok = true;
    expect(h.back()).toBe(true);
    ok = false;
    expect(h.forward()).toBe(false);
    expect(h.getState().current).toBe("a");
  });

  it("an async answer moves once it says yes, and not on no", async () => {
    let answer!: (ok: boolean) => void;
    const h = createHistory<string>({
      initial: "a",
      canLeave: () => new Promise<boolean>((r) => (answer = r)),
    });
    expect(h.push("b")).toBe(false);
    expect(h.getState().current).toBe("a");
    answer(false);
    await Promise.resolve();
    expect(h.getState().current).toBe("a");
    h.push("b");
    answer(true);
    await vi.waitFor(() => expect(h.getState().current).toBe("b"));
  });

  it("an answer that arrives after history moved on does nothing", async () => {
    let answer!: (ok: boolean) => void;
    let ask = true;
    const h = createHistory<string>({
      initial: "a",
      canLeave: () => (ask ? new Promise<boolean>((r) => (answer = r)) : true),
    });
    h.push("b");
    ask = false;
    h.replace("z");
    answer(true);
    await Promise.resolve();
    await Promise.resolve();
    expect(h.getState().entries).toEqual(["z"]);
  });

  it("isn't asked for pushing the current place, replace or reset", () => {
    const canLeave = vi.fn(() => false);
    const h = createHistory<string>({ initial: "a", canLeave });
    h.push("a");
    h.replace("b");
    h.reset("c");
    expect(canLeave).not.toHaveBeenCalled();
    expect(h.getState().current).toBe("c");
  });
});
