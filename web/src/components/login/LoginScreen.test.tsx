// Sign-in screen component tests (U1.4.2). Real React rendering in jsdom, same pattern as
// ConnectionError.test.tsx. The API calls are mocked; the background scene is replaced by a no-op
// (it is canvas-free DOM work covered by the visual e2e tests).
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchLoginLifetimeMinutes, loginWithCode, loginWithPin } from "../../lib/api";
import type { AuthResult } from "../../lib/api";
import { LoginScreen } from "./LoginScreen";
import { COPY } from "./loginText";

vi.mock("../../lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/api")>()),
  loginWithCode: vi.fn(),
  loginWithPin: vi.fn(),
  fetchLoginLifetimeMinutes: vi.fn(),
}));
vi.mock("./loginScene", () => ({ startLoginScene: () => () => {} }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SUCCESS: AuthResult = {
  access_token: "t",
  user: { id: 1, role: "admin" } as never,
} as AuthResult;

let host: HTMLDivElement;
let root: Root;
let queryClient: QueryClient;
let onSignedIn: ReturnType<typeof vi.fn>;

const flush = () => act(async () => {
  await new Promise((resolve) => setTimeout(resolve, 10));
});

function render(initialError: string | null = null, initialCooldown: { until: number; seconds: number } | null = null) {
  act(() => {
    root.render(
      <QueryClientProvider client={queryClient}>
        <LoginScreen onSignedIn={onSignedIn as () => Promise<void>} initialError={initialError} initialCooldown={initialCooldown} />
      </QueryClientProvider>,
    );
  });
}

const $ = <T extends Element = HTMLElement>(selector: string) => host.querySelector<T>(selector);
const keyButton = (label: string) => host.querySelector<HTMLButtonElement>(`.keys button[aria-label="${label}"]`)!;
const keyAt = (index: number) => host.querySelectorAll<HTMLButtonElement>(".keys button")[index]!;
const submitButton = () => $<HTMLButtonElement>("#submit")!;
const status = () => $("#status")?.textContent ?? "";
const enteredText = () => $(".sr-only")?.textContent ?? "";

function typeDigits(digits: string) {
  for (const digit of digits) {
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: digit, bubbles: true, cancelable: true }));
    });
  }
}

function pressKey(key: string) {
  act(() => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  });
}

function arrow(key: "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight") {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
  act(() => {
    (document.activeElement ?? document.body).dispatchEvent(event);
  });
  return event;
}

beforeEach(() => {
  // The screen sizes its type with media queries; jsdom has no matchMedia, so report no match.
  window.matchMedia = (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  }) as MediaQueryList;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  onSignedIn = vi.fn(async () => {});
  vi.mocked(fetchLoginLifetimeMinutes).mockResolvedValue(10);
  vi.mocked(loginWithCode).mockResolvedValue({ error: "AUTH_FAILED", message: "no" });
  vi.mocked(loginWithPin).mockResolvedValue({ error: "AUTH_FAILED", message: "no" });
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  queryClient.clear();
  vi.useRealTimers();
});

describe("LoginScreen keypad and code entry (U1.2.5, U1.2.3)", () => {
  it("starts in family mode with an 8-slot code and the server's lifetime in the hint", async () => {
    render();
    await flush();
    expect(host.querySelectorAll(".slot")).toHaveLength(8);
    expect(host.querySelector('.mode[aria-pressed="true"]')?.textContent).toBe(COPY.modeFamily);
    expect($(".hint")?.textContent).toBe("Family codes expire in 10 minutes.");
  });

  it("fills digits from the keyboard and deletes them with Backspace and the back key", () => {
    render();
    typeDigits("123");
    expect(enteredText()).toBe("3 of 8 digits entered");
    pressKey("Backspace");
    expect(enteredText()).toBe("2 of 8 digits entered");
    act(() => keyButton(COPY.labels.back).click());
    expect(enteredText()).toBe("1 of 8 digits entered");
  });

  it("clears every digit with the clear key", () => {
    render();
    typeDigits("4567");
    act(() => keyButton(COPY.labels.clear).click());
    expect(enteredText()).toBe("0 of 8 digits entered");
  });

  it("ignores a digit once the code is full and sends the code once when it reaches the length", async () => {
    vi.mocked(loginWithCode).mockResolvedValue(SUCCESS);
    render();
    typeDigits("12345678");
    typeDigits("9");
    await flush();
    expect(loginWithCode).toHaveBeenCalledTimes(1);
    expect(loginWithCode).toHaveBeenCalledWith("12345678");
    expect(onSignedIn).toHaveBeenCalledTimes(1);
  });

  it("switching to guest mode uses a 6-digit PIN and sends it to the PIN endpoint", async () => {
    vi.mocked(loginWithPin).mockResolvedValue(SUCCESS);
    render();
    act(() => host.querySelectorAll<HTMLButtonElement>(".mode")[1]!.click());
    expect(host.querySelectorAll(".slot")).toHaveLength(6);
    expect($(".hint")?.textContent).toBe(COPY.hintGuest);
    typeDigits("654321");
    await flush();
    expect(loginWithPin).toHaveBeenCalledWith("654321");
    expect(loginWithCode).not.toHaveBeenCalled();
  });

  it("does not send a short code from the Sign in button; it shakes the slots instead", async () => {
    render();
    typeDigits("123");
    expect(submitButton().getAttribute("aria-disabled")).toBe("true");
    act(() => submitButton().click());
    await flush();
    expect(loginWithCode).not.toHaveBeenCalled();
  });

  it("shows the busy state and locks the controls while a sign-in is pending", async () => {
    let finish: (value: AuthResult) => void = () => {};
    vi.mocked(loginWithCode).mockReturnValue(new Promise<AuthResult>((resolve) => { finish = resolve; }));
    render();
    typeDigits("12345678");
    await flush();
    expect(submitButton().textContent).toBe(COPY.signingIn);
    expect(keyAt(0).disabled).toBe(true);
    expect(submitButton().disabled).toBe(true);
    await act(async () => finish(SUCCESS));
    await flush();
    expect(onSignedIn).toHaveBeenCalled();
  });
});

describe("LoginScreen arrow keys on the keypad grid (U1.2.5)", () => {
  it("stops at the right edge of a row instead of wrapping to the next row", () => {
    render();
    act(() => keyAt(2).focus());
    arrow("ArrowRight");
    expect(document.activeElement).toBe(keyAt(2));
  });

  it("stops at the left edge of a row instead of wrapping to the previous row", () => {
    render();
    act(() => keyAt(3).focus());
    arrow("ArrowLeft");
    expect(document.activeElement).toBe(keyAt(3));
  });

  it("moves down a column and reaches Sign in from the bottom row", () => {
    render();
    act(() => keyAt(1).focus());
    arrow("ArrowDown");
    expect(document.activeElement).toBe(keyAt(4));
    act(() => keyAt(9).focus());
    arrow("ArrowDown");
    expect(document.activeElement).toBe(submitButton());
  });

  it("returns from Sign in to the bottom middle key (0)", () => {
    render();
    act(() => submitButton().focus());
    arrow("ArrowUp");
    expect(document.activeElement).toBe(keyAt(10));
    expect(keyAt(10).textContent).toBe("0");
  });

  it("moves Up from the first row to the mode switch, as in the design", () => {
    render();
    act(() => keyAt(0).focus());
    arrow("ArrowUp");
    expect(document.activeElement).toBe(host.querySelectorAll(".mode")[0]);
  });
});

describe("LoginScreen failures and rate limits (U1.2.1, U1.2.2)", () => {
  it("counts down after a rate limit, locks the keypad, and shows no error text", async () => {
    // a fully fake clock, so the rounded countdown does not drift with real elapsed time
    vi.useFakeTimers();
    vi.mocked(loginWithCode).mockResolvedValue({ error: "RATE_LIMITED", retry_after_seconds: 30 });
    render();
    typeDigits("12345678");
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    expect(status()).toBe("Too many attempts. Try again in 30 seconds.");
    expect(keyAt(0).disabled).toBe(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(keyAt(0).disabled).toBe(false);
    expect(status()).toBe("");
  });

  it("shows no countdown on a later mount when the deadline has passed", () => {
    render(null, { until: Date.now() - 1000, seconds: 30 });
    expect(keyAt(0).disabled).toBe(false);
    expect(status()).toBe("");
  });

  it("shows a deadline still in the future as a live countdown on mount", () => {
    render(null, { until: Date.now() + 20_000, seconds: 20 });
    expect(keyAt(0).disabled).toBe(true);
    expect(status()).toBe("Too many attempts. Try again in 20 seconds.");
  });

  it.each([
    ["a rejected code (401)", { error: "AUTH_FAILED", message: "no", status: 401 } as AuthResult, COPY.expiredFamily],
    ["the connection dropping", { error: "NETWORK", message: "no" } as AuthResult, COPY.network],
    ["a server error (500)", { error: "AUTH_FAILED", message: "no", status: 500 } as AuthResult, COPY.unavailable],
    ["no answer in time", { error: "TIMEOUT", message: "no" } as AuthResult, COPY.timeout],
    ["an answer with no session", { error: "AUTH_FAILED", message: "no", status: 200, noSession: true } as AuthResult, COPY.noSession],
  ])("shows one alert for %s and clears the digits", async (_label, answer, expected) => {
    vi.mocked(loginWithCode).mockResolvedValue(answer);
    render();
    typeDigits("12345678");
    await flush();
    expect(status()).toBe(expected);
    expect($(".status")?.getAttribute("role")).toBe("alert");
    expect(enteredText()).toBe("0 of 8 digits entered");
    expect(onSignedIn).not.toHaveBeenCalled();
  });

  it("uses the guest wording for a rejected PIN", async () => {
    vi.mocked(loginWithPin).mockResolvedValue({ error: "AUTH_FAILED", message: "no", status: 401 });
    render();
    act(() => host.querySelectorAll<HTMLButtonElement>(".mode")[1]!.click());
    typeDigits("000000");
    await flush();
    expect(status()).toBe(COPY.expiredGuest);
  });

  it("shows the no-session message when the sign-in request throws after an answer", async () => {
    vi.mocked(loginWithCode).mockRejectedValue(new Error("boom"));
    render();
    typeDigits("12345678");
    await flush();
    expect(status()).toBe(COPY.noSession);
    expect(onSignedIn).not.toHaveBeenCalled();
  });

  it("shows the message passed in from a deep link on mount", () => {
    render(COPY.deepLinkExpired);
    expect(status()).toBe(COPY.deepLinkExpired);
  });
});

// Regression (B-31 / owner report 21-12-2026): after sign-out the dark-theme attribute was still on the
// document root, so the scene read dark glyph colours. The sign-in screen must not see it, and must put
// back the saved theme when it is unmounted (the signed-in app keeps its theme).
describe("sign-in screen and the document theme attribute", () => {
  beforeEach(() => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    onSignedIn = vi.fn();
  });
  afterEach(() => {
    delete document.documentElement.dataset.theme;
  });

  it("hides the theme attribute while shown and does not restore an earlier choice on unmount (O-40)", () => {
    document.documentElement.dataset.theme = "light";
    render();

    expect(document.documentElement.hasAttribute("data-theme")).toBe(false);
    expect(document.documentElement.classList.contains("hl-login-page")).toBe(true);

    act(() => root.unmount());
    expect(document.documentElement.hasAttribute("data-theme")).toBe(false);
    expect(document.documentElement.classList.contains("hl-login-page")).toBe(false);

    // afterEach unmounts again; re-create the root so the shared afterEach stays valid.
    root = createRoot(host);
  });

  it("leaves the theme absent when no theme was set (light theme)", () => {
    render();

    expect(document.documentElement.hasAttribute("data-theme")).toBe(false);
    act(() => root.unmount());
    expect(document.documentElement.hasAttribute("data-theme")).toBe(false);
    root = createRoot(host);
  });
});
