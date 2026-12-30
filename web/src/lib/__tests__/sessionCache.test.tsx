import axios, { AxiosError, type AxiosResponse } from "axios";
import { QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  ACCESS_KEY, api, clearTokens, libraryFirstPageQuery, loginWithPin, logout, qk, queryClient,
  getAccessToken, getRefreshToken, setTokens, useFile, useFileCounts, useFiles,
} from "../api";
import { useAppStore } from "../store";

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true }));
});

afterEach(() => {
  clearTokens();
  queryClient.clear();
  vi.unstubAllGlobals();
});

it("drops retained watch data and cancels an old request when the session ends", async () => {
  setTokens({ access_token: "first" });
  const first = libraryFirstPageQuery();
  const detail = qk.file(7);
  const counts = qk.filesCounts();
  queryClient.setQueryData(detail, { id: 7, last_pos: 42, completed: true });
  queryClient.setQueryData(counts, { watched: 1 });
  queryClient.setQueryData(qk.loginLifetime(), 5);
  let signal: AbortSignal | undefined;
  let finish!: (result: { data: unknown }) => void;
  vi.spyOn(api, "get").mockImplementation((_url, config) => {
    signal = config?.signal as AbortSignal;
    return new Promise((resolve) => { finish = resolve; });
  });
  vi.spyOn(api, "post")
    .mockResolvedValueOnce({ data: null })
    .mockResolvedValueOnce({ data: { access_token: "second", refresh_token: null } });
  const oldPrefetch = queryClient.prefetchQuery(first);

  await logout();
  expect(signal?.aborted).toBe(true);
  await loginWithPin("123456");
  finish({ data: [{ id: 7, last_pos: 42 }] });
  await oldPrefetch;
  expect(queryClient.getQueryData(first.queryKey)).toBeUndefined();
  expect(queryClient.getQueryData(detail)).toBeUndefined();
  expect(queryClient.getQueryData(counts)).toBeUndefined();
  expect(queryClient.getQueryData(qk.loginLifetime())).toBe(5);
});

it("keeps cards during a filter change but discards all previous watch data on sign-in", async () => {
  const file = { id: 7, file_name: "fixture.mp4", file_type: "video" as const, file_size: 1, last_pos: 42, completed: true };
  setTokens({ access_token: "first" });
  queryClient.setQueryData(libraryFirstPageQuery().queryKey, { files: [file] });
  queryClient.setQueryData(qk.file(7), file);
  queryClient.setQueryData(qk.filesCounts(), { watched: 1 });
  useAppStore.getState().setPreviewFile(file);
  vi.spyOn(api, "get").mockImplementation(() => new Promise(() => {}));
  vi.spyOn(api, "post").mockResolvedValue({ data: { access_token: "second", refresh_token: null } });

  function Library({ search }: { search?: string }) {
    const list = useFiles(null, undefined, search);
    const detail = useFile(7);
    const counts = useFileCounts();
    return <output>{[
      list.data?.files[0]?.last_pos, detail.data?.last_pos, counts.data?.watched,
    ].map((value) => value ?? "-").join(",")}</output>;
  }

  const host = document.createElement("div");
  const root = createRoot(host);
  const render = (search?: string) => act(() => root.render(
    <QueryClientProvider client={queryClient}><Library search={search} /></QueryClientProvider>,
  ));
  try {
    render();
    expect(host.textContent).toBe("42,42,1");
    render("new filter");
    expect(host.textContent).toBe("42,42,1");

    await act(async () => { await loginWithPin("123456"); });
    expect(host.textContent).toBe("-,-,-");
    expect(useAppStore.getState().previewFile).toBeNull();
  } finally {
    act(() => root.unmount());
  }
});

it("does not let an earlier session's refresh replace the current credentials", async () => {
  setTokens({ access_token: "first", refresh_token: "first-refresh" });
  let finishRefresh!: (response: { data: unknown }) => void;
  const refresh = vi.spyOn(axios, "post").mockImplementation(
    () => new Promise((resolve) => { finishRefresh = resolve; }),
  );
  const request = api.get("/files", {
    adapter: async (config) => {
      const response: AxiosResponse = {
        status: 401, statusText: "Unauthorized", config, data: null, headers: {},
      };
      throw new AxiosError("Unauthorized", undefined, config, undefined, response);
    },
  }).catch((error: unknown) => error);
  await vi.waitFor(() => expect(refresh).toHaveBeenCalledOnce());
  setTokens({ access_token: "second" });

  finishRefresh({ data: { access_token: "first-renewed", refresh_token: "first-rotated" } });
  await request;
  expect(getAccessToken()).toBe("second");
  expect(getRefreshToken()).toBeNull();
});

it("clears cached data when another tab replaces the session", async () => {
  setTokens({ access_token: "first" });
  const previousKey = qk.file(7);
  queryClient.setQueryData(previousKey, { id: 7, last_pos: 42 });
  localStorage.setItem(ACCESS_KEY, "second");
  const adapter = vi.fn();

  await expect(api.get("/files/7", { adapter })).rejects.toMatchObject({ code: "ERR_CANCELED" });
  expect(adapter).not.toHaveBeenCalled();
  window.dispatchEvent(new StorageEvent("storage", { key: ACCESS_KEY, newValue: "second" }));

  expect(getAccessToken()).toBe("second");
  expect(queryClient.getQueryData(previousKey)).toBeUndefined();
});
