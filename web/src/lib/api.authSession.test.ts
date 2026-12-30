import axios, { AxiosError, type AxiosAdapter } from "axios";
import { afterEach, expect, it, vi } from "vitest";
import { api, clearTokens, getAccessToken, getAuthSession, setTokens } from "./api";

afterEach(clearTokens);

it.each([false, true])("only retries a playback start within its original sign-in (account replaced: %s)", async (replaceAccount) => {
  setTokens({ access_token: "family-fixture", refresh_token: "family-refresh-fixture" });
  const session = getAuthSession();
  let finishRefresh!: () => void;
  let refreshStarted!: () => void;
  const refreshing = new Promise<void>(resolve => { refreshStarted = resolve; });
  vi.spyOn(axios, "post").mockImplementationOnce(() => new Promise(resolve => {
    finishRefresh = () => resolve({ data: { access_token: "renewed-fixture" } });
    refreshStarted();
  }));

  const send = vi.fn<AxiosAdapter>();
  send.mockImplementationOnce(async config => {
    throw new AxiosError("Expired", undefined, config, undefined, {
      config, status: 401, statusText: "Unauthorized", headers: {}, data: {},
    });
  }).mockImplementationOnce(async config => ({
    config, status: 200, statusText: "OK", headers: {}, data: config.headers.get("Authorization"),
  }));
  const result = api.post("/playback/start", {}, { adapter: send }).catch(error => error);
  await refreshing;
  if (replaceAccount) setTokens({ access_token: "guest-fixture", refresh_token: null });
  finishRefresh();

  if (replaceAccount) {
    expect(axios.isCancel(await result)).toBe(true);
    expect(getAccessToken()).toBe("guest-fixture");
    expect(send).toHaveBeenCalledTimes(1);
  } else {
    expect((await result).data).toBe("Bearer renewed-fixture");
    expect(getAuthSession()).toBe(session);
    expect(send).toHaveBeenCalledTimes(2);
  }
});
