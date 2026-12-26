import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { fetchLoginLifetimeMinutes, isAuthSuccess, loginWithCode, loginWithPin, qk } from "../../lib/api";
import type { AuthResult } from "../../lib/api";
import { COPY, CODE_LENGTH, failureCopy } from "./loginText";
import type { LoginMode } from "./loginText";
import { activeLoginCooldown } from "./cooldown";
import type { LoginCooldown } from "./cooldown";
import { readLoginTheme, writeLoginTheme } from "../../lib/homePrefs";
import type { Theme } from "../../lib/homePrefs";
import "./login.css";

// The same sun and moon icons as the home top bar (HomeHeader), so the two theme buttons match.
const THEME_ICON_MOON = <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />;
const THEME_ICON_SUN = (
  <>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2v2m0 16v2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M2 12h2m16 0h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
  </>
);

function DeleteIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M21 5H9l-6 7 6 7h12a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1z" />
      <path d="m18 9-6 6m0-6 6 6" />
    </svg>
  );
}

export function LoginScreen({
  onSignedIn,
  initialError,
  initialCooldown = null,
}: {
  onSignedIn: () => Promise<void>;
  initialError: string | null;
  initialCooldown?: LoginCooldown | null;
}) {
  const modeRefs = useRef<(HTMLButtonElement | null)[]>([]);
  // U1.3.8 (O-17): the sign-in background scene. The static gradient stays underneath it.
  const rootRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<HTMLDivElement>(null);
  const stripTopRef = useRef<HTMLDivElement>(null);
  const stripBottomRef = useRef<HTMLDivElement>(null);

  const [mode, setMode] = useState<LoginMode>("family");
  // O-42: the sign-in screen starts light; the top-bar button switches it for this tab only.
  const [loginTheme, setLoginTheme] = useState<Theme>(readLoginTheme);
  const loginDark = loginTheme === "dark";
  const [digits, setDigits] = useState("");
  const [message, setMessage] = useState<string | null>(initialError);
  // A remount after the deadline has passed starts with no countdown (U1.2.1).
  const activeCooldown = activeLoginCooldown(initialCooldown, Date.now());
  const [cooldownUntil, setCooldownUntil] = useState(() => activeCooldown?.until ?? 0);
  const [cooldownTotal, setCooldownTotal] = useState(() => activeCooldown?.seconds ?? 0);
  const lifetime = useQuery({
    queryKey: qk.loginLifetime(),
    queryFn: fetchLoginLifetimeMinutes,
    staleTime: Infinity,
    retry: false,
  });
  const [now, setNow] = useState(Date.now());
  const slotsRef = useRef<HTMLDivElement>(null);
  const keys = useRef<(HTMLButtonElement | null)[]>([]);
  const submitTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const digitsRef = useRef(digits);
  const busyRef = useRef(false);
  const queryClient = useQueryClient();
  const loginMutation = useMutation<AuthResult, Error, { mode: LoginMode; value: string }>({
    mutationFn: ({ mode: selectedMode, value }) =>
      selectedMode === "family" ? loginWithCode(value) : loginWithPin(value),
    retry: false,
  });
  const length = CODE_LENGTH[mode];
  const remaining = Math.max(0, Math.ceil((cooldownUntil - now) / 1000));
  const cooldownFraction = cooldownTotal > 0 ? Math.max(0, Math.min(1, (cooldownUntil - now) / (cooldownTotal * 1000))) : 0;
  const cooldownMessage = remaining > 0 ? COPY.cooldown(remaining) : null;
  const shownMessage = cooldownMessage ?? message;
  const busy = loginMutation.isPending;
  digitsRef.current = digits;

  const submit = useCallback(
    async (value: string) => {
      if (busyRef.current || cooldownUntil > Date.now()) return;
      if (value.length !== CODE_LENGTH[mode]) {
        shakeSlots();
        return;
      }

      busyRef.current = true;
      setMessage(null);
      try {
        const result = await loginMutation.mutateAsync({ mode, value });
        if (!isAuthSuccess(result)) {
          if (result.error === "RATE_LIMITED") {
            const seconds = Math.max(1, Math.ceil(result.retry_after_seconds));
            setCooldownTotal(seconds);
            setCooldownUntil(Date.now() + seconds * 1000);
            setMessage(null); // the countdown message is derived from the cooldown (below)
            setDigits("");
            shakeSlots();
            return;
          }
          setMessage(failureCopy(result, mode));
          setDigits("");
          shakeSlots();
          requestAnimationFrame(() => keys.current[0]?.focus());
          return;
        }

        // Flush what the previous session cached before the new session loads its data (U3.4.13).
        // Running this first keeps the library's first page, prefetched by onSignedIn, from being refetched.
        await queryClient.invalidateQueries();
        await onSignedIn();
      } catch {
        // Thrown after a sign-in answer, so the problem is the session start, not the connection (U1.2.2).
        setMessage(COPY.noSession);
        setDigits("");
        shakeSlots();
        requestAnimationFrame(() => keys.current[0]?.focus());
      } finally {
        busyRef.current = false;
      }
    },
    [cooldownUntil, loginMutation, mode, onSignedIn, queryClient],
  );
  const submitRef = useRef(submit);
  const submitButtonRef = useRef<HTMLButtonElement>(null);

  // The design's shake: restart the animation on the slots (no request is sent).
  function shakeSlots() {
    const el = slotsRef.current;
    if (!el) return;
    el.classList.remove("is-shake");
    void el.offsetWidth;
    el.classList.add("is-shake");
  }
  submitRef.current = submit;

  const appendDigit = useCallback(
    (digit: string) => {
      if (busyRef.current || remaining > 0) return;
      setMessage(null);
      setDigits((current) => {
        if (current.length >= length) return current;
        const next = current + digit;
        if (next.length === length) {
          if (submitTimer.current) clearTimeout(submitTimer.current);
          submitTimer.current = setTimeout(() => {
            submitTimer.current = null;
            void submitRef.current(next);
          }, 0);
        }
        return next;
      });
    },
    [length, remaining],
  );

  const removeLastDigit = useCallback(() => {
    if (busyRef.current || remaining > 0) return;
    if (submitTimer.current) clearTimeout(submitTimer.current);
    setDigits((current) => current.slice(0, -1));
    setMessage(null);
  }, [remaining]);

  // W6.1.1: the scoped palette (styles/tokens.css) applies to the document root while this screen is shown.
  // The layout effect marks the root before the first paint, so the sign-in tokens apply from the start.
  // The app's dark-theme attribute is lifted while the sign-in screen is shown, so the scene reads the same
  // palette as a fresh load. It is put back on unmount, so the signed-in theme is unchanged.
  useLayoutEffect(() => {
    // O-40: the sign-in screen is always dark (its own dark palette, hl-login-page). The theme attribute is
    // cleared here; the next session sets it (resetThemeToDark on sign-in).
    const root = document.documentElement;
    root.classList.add("hl-login-page");
    delete root.dataset.theme;
    root.dataset.loginTheme = loginTheme;
    return () => {
      root.classList.remove("hl-login-page");
      delete root.dataset.loginTheme;
    };
  }, [loginTheme]);

  useEffect(() => {
    return () => {
      if (submitTimer.current) clearTimeout(submitTimer.current);
    };
  }, []);

  useEffect(() => {
    if (!cooldownUntil) return;
    const timer = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, [cooldownUntil]);

  useEffect(() => {
    if (remaining === 0 && cooldownUntil) {
      setCooldownUntil(0);
      setMessage(null);
    }
  }, [cooldownUntil, remaining]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const activeIndex = keys.current.indexOf(
        document.activeElement as HTMLButtonElement,
      );
      if (/^[0-9]$/.test(event.key)) {
        event.preventDefault();
        appendDigit(event.key);
        return;
      }
      if (event.key === "Backspace" || event.key === "Delete") {
        event.preventDefault();
        removeLastDigit();
        return;
      }
      // TV back keys (design): delete a digit when there is one, otherwise leave the key to the system.
      const isBackKey =
        event.key === "Escape" || event.key === "GoBack" || event.key === "BrowserBack" ||
        event.keyCode === 10009 || event.keyCode === 461;
      if (isBackKey) {
        if (digitsRef.current) {
          event.preventDefault();
          removeLastDigit();
        }
        return;
      }
      if (event.key === "Enter") {
        const active = document.activeElement;
        if (active && active !== document.body) return; // a focused control handles Enter itself
        event.preventDefault();
        void submitRef.current(digitsRef.current);
        return;
      }
      // Arrow keys move in space, as on a D-pad: the keypad is a 3-column grid (U1.2.5).
      const isArrow = event.key === "ArrowLeft" || event.key === "ArrowRight" || event.key === "ArrowUp" || event.key === "ArrowDown";
      if (!isArrow) return;
      const active = document.activeElement;
      const onSubmit = active !== null && active === submitButtonRef.current;
      const onBody = !active || active === document.body;
      if (!onBody && !onSubmit && activeIndex < 0) return; // mode switch and other controls keep their own keys
      event.preventDefault();
      if (onSubmit) {
        if (event.key === "ArrowUp") keys.current[10]?.focus(); // back to the bottom middle key (0)
        return;
      }
      if (activeIndex < 0) {
        keys.current[0]?.focus();
        return;
      }
      const row = Math.floor(activeIndex / 3);
      const col = activeIndex % 3;
      if (event.key === "ArrowUp" && row === 0) return; // the mode switch listener takes this key (design)
      if (event.key === "ArrowDown" && row === 3) {
        submitButtonRef.current?.focus();
        return;
      }
      const nextCol = event.key === "ArrowLeft" ? Math.max(0, col - 1) : event.key === "ArrowRight" ? Math.min(2, col + 1) : col;
      const nextRow = event.key === "ArrowUp" ? row - 1 : event.key === "ArrowDown" ? row + 1 : row;
      keys.current[nextRow * 3 + nextCol]?.focus();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [appendDigit, removeLastDigit]);

  const switchMode = (nextMode: LoginMode) => {
    if (busy || remaining > 0) return;
    if (submitTimer.current) clearTimeout(submitTimer.current);
    setMode(nextMode);
    setDigits("");
    setMessage(null);
  };

  const keypad = [
    "1", "2", "3",
    "4", "5", "6",
    "7", "8", "9",
    "clear", "0", "back",
  ];
  const disabled = busy || remaining > 0;

  const press = (key: string) => {
    if (key === "clear") {
      if (submitTimer.current) clearTimeout(submitTimer.current);
      setDigits("");
      setMessage(null);
    } else if (key === "back") {
      removeLastDigit();
    } else {
      appendDigit(key);
    }
  };

  // the design's responsive rem scale for the sign-in screen only; reset when it unmounts
  useEffect(() => {
    const html = document.documentElement;
    const previous = html.style.fontSize;
    const previousGutter = html.style.scrollbarGutter;
    html.style.scrollbarGutter = "auto"; // the design has no reserved scrollbar gutter
    const apply = () => {
      let size = "16px";
      if (matchMedia("(min-width: 60rem)").matches) size = "18px";
      if (matchMedia("(min-width: 90rem)").matches) size = "20px";
      if (matchMedia("(min-width: 120rem)").matches) size = "24px";
      if (matchMedia("(min-width: 60rem) and (max-height: 52rem)").matches) size = "16px";
      html.style.fontSize = size;
    };
    apply();
    window.addEventListener("resize", apply);
    return () => {
      window.removeEventListener("resize", apply);
      html.style.fontSize = previous;
      html.style.scrollbarGutter = previousGutter;
    };
  }, []);

  // U1.3.8: the scene is its own chunk, loaded in an idle callback after the keypad is up, so it never
  // delays the first usable screen. The cleanup cancels a pending start and removes every listener and loop.
  useEffect(() => {
    const root = rootRef.current;
    const layer = sceneRef.current;
    if (!root || !layer) return;
    let cancelled = false;
    let stop: (() => void) | undefined;
    const start = () => {
      void import("./loginScene").then(({ startLoginScene }) => {
        if (cancelled) return;
        stop = startLoginScene({
          root,
          layer,
          topStrip: stripTopRef.current,
          bottomStrip: stripBottomRef.current,
        });
      });
    };
    const hasIdle = typeof window.requestIdleCallback === "function";
    const handle = hasIdle ? window.requestIdleCallback(start, { timeout: 800 }) : window.setTimeout(start, 200);
    return () => {
      cancelled = true;
      if (hasIdle) window.cancelIdleCallback(handle);
      else window.clearTimeout(handle);
      stop?.();
    };
  }, [loginTheme]); // the scene is rebuilt with the palette of the chosen sign-in theme

  // arrow up from the first row of keys moves to the mode switch, as in the design
  useEffect(() => {
    const onArrowUp = (event: KeyboardEvent) => {
      if (event.key !== "ArrowUp") return;
      const activeIndex = keys.current.indexOf(document.activeElement as HTMLButtonElement);
      if (activeIndex >= 0 && activeIndex < 3) {
        event.preventDefault();
        modeRefs.current[mode === "family" ? 0 : 1]?.focus();
      }
    };
    window.addEventListener("keydown", onArrowUp);
    return () => window.removeEventListener("keydown", onArrowUp);
  }, [mode]);

  return (
    <div className="hl-login" ref={rootRef} data-hl-login="">
      <div className="scene" ref={sceneRef} aria-hidden="true" />
      <div className="page">
        <div className="container">
          <header className="top">
            <a className="brand" href="/" aria-label={COPY.labels.home}>
              <svg className="mark" viewBox="0 0 24 24" aria-hidden="true">
                <path fill="currentColor" d="M12 2.5c.6 3.1 4.5 5.2 4.5 10a4.5 4.5 0 0 1-9 0c0-2.1 1-3.6 2.2-4.8.2 1.6.9 2.6 1.9 3.1-.3-3.2.2-5.9.4-8.3z" />
              </svg>
              Hearth
            </a>
            <button
              type="button"
              className="theme-btn"
              aria-label={loginDark ? "Switch to light theme" : "Switch to dark theme"}
              aria-pressed={loginDark}
              title={loginDark ? "Light theme" : "Dark theme"}
              onClick={() => {
                const next: Theme = loginDark ? "light" : "dark";
                writeLoginTheme(next);
                setLoginTheme(next);
              }}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                {loginDark ? THEME_ICON_SUN : THEME_ICON_MOON}
              </svg>
            </button>
          </header>
        </div>

        <div className="strip strip--top" aria-hidden="true">
          <div className="stripcv" ref={stripTopRef} />
        </div>

        <main className="container stage" id="main">
          <section className="hero" aria-labelledby="title">
            <h1 id="title">{COPY.title}</h1>
            <div className="instructions">
              <p className="lead">{COPY.lead}</p>
              <p className="tv-hint">{COPY.tvHint}</p>
            </div>
          </section>

          <section className="panel" aria-label={COPY.labels.panel}>
            <div className="tray" role="group" aria-label={COPY.labels.modes}>
              {(["family", "guest"] as const).map((loginMode, index) => (
                <button
                  key={loginMode}
                  ref={(node) => { modeRefs.current[index] = node; }}
                  type="button"
                  className="mode"
                  aria-pressed={mode === loginMode}
                  disabled={disabled}
                  onClick={() => switchMode(loginMode)}
                >
                  {loginMode === "family" ? COPY.modeFamily : COPY.modeGuest}
                </button>
              ))}
            </div>
            <p className="hint">
              {mode === "family"
                ? COPY.hintFamily(lifetime.data)
                : COPY.hintGuest}
            </p>

            <div
              className="slots"
              ref={slotsRef}
              aria-hidden="true"
              style={{ "--n": length } as CSSProperties}
            >
              {Array.from({ length }).map((_, index) => (
                <span
                  key={index}
                  className={`slot${index === digits.length && !busy && remaining === 0 ? " is-active" : ""}`}
                >
                  {index < digits.length ? "•" : ""}
                </span>
              ))}
            </div>
            <span className="sr-only">{`${digits.length} of ${length} digits entered`}</span>

            <div className="keys" role="group" aria-label={COPY.labels.keypad}>
              {keypad.map((key, index) => (
                <button
                  key={key}
                  ref={(node) => { keys.current[index] = node; }}
                  type="button"
                  className={key === "clear" ? "key key--text" : "key"}
                  disabled={disabled}
                  aria-label={key === "clear" ? COPY.labels.clear : key === "back" ? COPY.labels.back : key}
                  onPointerDown={(event) => {
                    if (event.pointerType === "mouse" && event.button !== 0) return;
                    event.preventDefault();
                    press(key);
                  }}
                  onClick={(event) => {
                    // keyboard and remote activation only; pointer presses already acted on pointerdown
                    if (event.detail === 0) press(key);
                  }}
                >
                  {key === "clear" ? "Clear" : key === "back" ? <DeleteIcon /> : key}
                </button>
              ))}
            </div>

            <button
              ref={submitButtonRef}
              type="button"
              id="submit"
              className="submit"
              disabled={disabled}
              aria-disabled={disabled || digits.length !== length}
              onClick={() => void submit(digits)}
            >
              {busy ? COPY.signingIn : COPY.submit}
            </button>

            <div className="meter" hidden={!busy && remaining === 0}>
              <span
                className={busy ? "is-busy" : undefined}
                style={!busy && remaining > 0 ? { transform: `scaleX(${cooldownFraction})` } : undefined}
              />
            </div>
            <p
              className="status"
              id="status"
              data-tone={shownMessage ? "error" : undefined}
              role={shownMessage ? "alert" : undefined}
            >
              {shownMessage}
            </p>

            <p className="help">{COPY.noCodeYet}</p>
          </section>
        </main>

        <div className="strip strip--bottom" aria-hidden="true">
          <div className="stripcv" ref={stripBottomRef} />
        </div>

        <div className="container">
          <footer className="foot">
            <p>{COPY.footerLibrary}</p>
            <p>{COPY.footerDevices}</p>
          </footer>
        </div>
      </div>
    </div>
  );
}
