import { act, renderHook, waitFor } from "@testing-library/react";
import { fakeChatBackend } from "../test/fake-chat-backend";
import { createChatClient, createFolderLookup, useChatFolder } from "./client";

describe("createChatClient", () => {
  it("makes the backend and store on first use and shares them", () => {
    const make = vi.fn(() => fakeChatBackend());
    const client = createChatClient(make);
    expect(make).not.toHaveBeenCalled();
    const store = client.store();
    expect(client.store()).toBe(store);
    expect(client.backend()).toBe(client.backend());
    expect(make).toHaveBeenCalledTimes(1);
  });

  it("chat client factory resets in tests", () => {
    const backends = [fakeChatBackend(), fakeChatBackend()];
    const client = createChatClient(() => backends.shift() ?? fakeChatBackend());
    const first = client.store();
    const dispose = vi.spyOn(first, "dispose");
    const firstBackend = client.backend();
    client.reset();
    expect(dispose).toHaveBeenCalled();
    expect(client.store()).not.toBe(first);
    expect(client.backend()).not.toBe(firstBackend);
  });
});

describe("createFolderLookup", () => {
  it("looks the folder up once and shares the answer", async () => {
    const lookup = vi.fn(async () => "/data/chats");
    const folder = createFolderLookup(lookup, vi.fn(), "no folder");
    expect(await folder.get()).toBe("/data/chats");
    expect(await folder.get()).toBe("/data/chats");
    expect(lookup).toHaveBeenCalledTimes(1);
    folder.reset();
    await folder.get();
    expect(lookup).toHaveBeenCalledTimes(2);
  });

  it("a failure is reported once and leaves chats with no folder", async () => {
    const failure = new Error("denied");
    const onError = vi.fn();
    const folder = createFolderLookup(() => Promise.reject(failure), onError, "Couldn't make it");
    expect(await folder.get()).toBeUndefined();
    expect(await folder.get()).toBeUndefined();
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith("Couldn't make it", failure);
  });
});

describe("useChatFolder", () => {
  it("is null until the lookup settles, then the folder", async () => {
    let answer: (path: string) => void = () => {};
    const folder = createFolderLookup(
      () =>
        new Promise<string>((r) => {
          answer = r;
        }),
      vi.fn(),
      "x",
    );
    const { result } = renderHook(() => useChatFolder(folder));
    expect(result.current).toBeNull();
    await act(async () => answer("/data/chats"));
    expect(result.current).toBe("/data/chats");
  });

  it("disabled (e.g. no native engine) looks nothing up", async () => {
    const lookup = vi.fn(async () => "/x");
    const { result } = renderHook(() =>
      useChatFolder(createFolderLookup(lookup, vi.fn(), "x"), false),
    );
    await waitFor(() => expect(result.current).toBeNull());
    expect(lookup).not.toHaveBeenCalled();
  });
});

it("a throwing onError still leaves later lookups resolving to no folder", async () => {
  const folder = createFolderLookup(
    () => Promise.reject(new Error("denied")),
    () => {
      throw new Error("reporter broke");
    },
    "x",
  );
  await expect(folder.get()).resolves.toBeUndefined();
  await expect(folder.get()).resolves.toBeUndefined();
});

it("useChatFolder goes back to null when disabled or given another lookup", async () => {
  const a = createFolderLookup(async () => "/a", vi.fn(), "x");
  const b = createFolderLookup(() => new Promise<string>(() => {}), vi.fn(), "x");
  const { result, rerender } = renderHook(({ folder, enabled }) => useChatFolder(folder, enabled), {
    initialProps: { folder: a, enabled: true },
  });
  await waitFor(() => expect(result.current).toBe("/a"));
  rerender({ folder: a, enabled: false });
  expect(result.current).toBeNull();
  rerender({ folder: a, enabled: true });
  await waitFor(() => expect(result.current).toBe("/a"));
  rerender({ folder: b, enabled: true });
  expect(result.current).toBeNull();
});
