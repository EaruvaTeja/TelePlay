import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { fetchLoginLifetimeMinutes, isAuthSuccess, loginWithCode, loginWithPin, qk } from "../../lib/api";
import type { AuthFailure, AuthResult } from "../../lib/api";
import { COPY, CODE_LENGTH } from "./loginText";
import type { LoginMode } from "./loginText";
import { startLoginScene } from "./loginScene";
import { activeLoginCooldown } from "./cooldown";
import type { LoginCooldown } from "./cooldown";
import "./login.css";

// The failure message for an answer that is not a session (the V2 design copy).
function failureCopy(result: AuthFailure, mode: LoginMode): string {
  if (result.error === "NETWORK") return COPY.network;
  if (result.noSession) return COPY.noSession;
  if (result.status !== undefined && result.status >= 500) return COPY.unavailable;
  return mode === "family" ? COPY.expiredFamily : COPY.expiredGuest;
}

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
  const rootRef = useRef<HTMLDivElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<HTMLCanvasElement>(null);
  const cvTopRef = useRef<HTMLCanvasElement>(null);
  const cvBottomRef = useRef<HTMLCanvasElement>(null);
  const modeRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const [mode, setMode] = useState<LoginMode>("family");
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

        await onSignedIn();
        await queryClient.invalidateQueries();
      } catch {
        setMessage(COPY.network);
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

  // W6.1.1: the scoped palette (login.css) applies to the document root while this screen is shown.
  // A layout effect runs before the background scene reads the tokens.
  useLayoutEffect(() => {
    document.documentElement.classList.add("hl-login-page");
    return () => document.documentElement.classList.remove("hl-login-page");
  }, []);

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
      const offsets: Record<string, number> = {
        ArrowLeft: -1,
        ArrowRight: 1,
        ArrowUp: -3,
        ArrowDown: 3,
      };
      const offset = offsets[event.key];
      if (offset !== undefined) {
        event.preventDefault();
        const next = activeIndex < 0 ? 0 : activeIndex + offset;
        if (next >= 0 && next < 12) keys.current[next]?.focus();
      }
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

  // background scene: desktop field and chips, phone strips (E2.3). Cleanup removes all listeners.
  useEffect(() => {
    if (!rootRef.current || !pageRef.current || !sceneRef.current || !cvTopRef.current || !cvBottomRef.current) return;
    return startLoginScene({
      root: rootRef.current,
      page: pageRef.current,
      scene: sceneRef.current,
      cvTop: cvTopRef.current,
      cvBottom: cvBottomRef.current,
    });
  }, []);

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
      <canvas id="scene" ref={sceneRef} aria-hidden="true" />
      <div className="wash" aria-hidden="true" />
      <div className="page" ref={pageRef}>
        <div className="container">
          <header className="top">
            <a className="brand" href="/" aria-label="Hearth home">
              <svg className="mark" viewBox="0 0 24 24" aria-hidden="true">
                <path fill="currentColor" d="M12 2.5c.6 3.1 4.5 5.2 4.5 10a4.5 4.5 0 0 1-9 0c0-2.1 1-3.6 2.2-4.8.2 1.6.9 2.6 1.9 3.1-.3-3.2.2-5.9.4-8.3z" />
              </svg>
              Hearth
            </a>
          </header>
        </div>

        <div className="strip strip--top" aria-hidden="true">
          <canvas className="stripcv" id="cvTop" ref={cvTopRef} />
        </div>

        <main className="container stage" id="main">
          <section className="hero" aria-labelledby="title">
            <h1 id="title">Sign in to Hearth.</h1>
            <div className="instructions">
              <p className="lead">Enter the code from your Telegram bot.</p>
              <p className="tv-hint">On the TV, arrow keys move, Enter selects, and Back deletes a digit.</p>
            </div>
          </section>

          <section className="panel" aria-label="Enter your code">
            <div className="tray" role="group" aria-label="Sign-in type">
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
                  {loginMode === "family" ? "Family code" : "Guest PIN"}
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

            <div className="keys" role="group" aria-label="Keypad">
              {keypad.map((key, index) => (
                <button
                  key={key}
                  ref={(node) => { keys.current[index] = node; }}
                  type="button"
                  className={key === "clear" ? "key key--text" : "key"}
                  disabled={disabled}
                  aria-label={key === "clear" ? "Clear code" : key === "back" ? "Delete last digit" : key}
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
              type="button"
              id="submit"
              className="submit"
              disabled={disabled}
              aria-disabled={disabled || digits.length !== length}
              onClick={() => void submit(digits)}
            >
              {busy ? "Signing in…" : "Sign in"}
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

            <p className="help">No code yet? Message the Hearth bot on Telegram and it will send you one.</p>
          </section>
        </main>

        <div className="strip strip--bottom" aria-hidden="true">
          <canvas className="stripcv" id="cvBottom" ref={cvBottomRef} />
        </div>

        <div className="container">
          <footer className="foot">
            <p>video library.</p>
            <p>Two devices can stream at once.</p>
          </footer>
        </div>
      </div>
    </div>
  );
}
