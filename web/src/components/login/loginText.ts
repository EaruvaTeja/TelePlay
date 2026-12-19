// Shared sign-in helpers, moved unchanged from App.tsx (E2). Used by the sign-in screen and the app.
import type { AuthFailure } from "../../lib/api";

export type LoginMode = "family" | "guest";

export const CODE_LENGTH: Record<LoginMode, number> = { family: 8, guest: 6 };

// W6.4.1: the design (the V2 design) gives every wait in seconds.
function humanizeRetry(seconds: number): string {
  const total = Math.max(1, Math.ceil(seconds));
  return `${total} ${total === 1 ? "second" : "seconds"}`;
}

// The screen's copy, exactly as the V2 design writes it (the copy is now checked by the behaviour tests).
export const COPY = {
  expiredFamily: "That code didn't work. Check the latest message from the bot.",
  expiredGuest: "That PIN didn't work. Ask the family for a new one.",
  unavailable: "Hearth is unavailable right now. Try again in a moment.",
  noSession: "Hearth could not start a session. Please try again.",
  network: "Can't reach Hearth right now. Check your connection and try again.",
  timeout: "Hearth is taking too long to respond. Try again in a moment.",
  deepLinkExpired: "Code expired. Please request a new one from the bot.",
  cooldown: (seconds: number) => `Too many attempts. Try again in ${humanizeRetry(seconds)}.`,
  // The lifetime comes from the server (GET /auth/bot/info); "soon" is shown only if it cannot be read (K-20).
  hintFamily: (minutes?: number | null) =>
    minutes ? `Family codes expire in ${minutes} ${minutes === 1 ? "minute" : "minutes"}.` : "Family codes expire soon.",
  hintGuest: "Guest PINs last 24 hours and can only play.",
  // Sign-in screen text (U1.2.4): the same words the design uses, kept in this file only.
  title: "Sign in to Hearth.",
  lead: "Enter the code from your Telegram bot.",
  tvHint: "On the TV, arrow keys move, Enter selects, and Back deletes a digit.",
  modeFamily: "Family code",
  modeGuest: "Guest PIN",
  submit: "Sign in",
  signingIn: "Signing in…",
  noCodeYet: "No code yet? Message the Hearth bot on Telegram and it will send you one.",
  footerLibrary: "video library.",
  footerDevices: "Two devices can stream at once.",
  labels: {
    home: "Hearth home",
    panel: "Enter your code",
    modes: "Sign-in type",
    keypad: "Keypad",
    clear: "Clear code",
    back: "Delete last digit",
  },
  // Sign-in transition and the messages App shows after a sign-in attempt.
  transitionTitle: "Signing you in",
  transitionSub: "Opening your home",
  welcome: "Welcome home.",
  verifyAccount: "Could not verify your account. Please sign in again.",
  verifySession: "Could not verify your session.",
};

// U1.2.2: the message for an answer that is not a session. One rule for the screen and the deep link.
export function isTransientFailure(result: AuthFailure): boolean {
  return result.error === "NETWORK" || result.error === "TIMEOUT" || (result.status !== undefined && result.status >= 500);
}

export function failureCopy(result: AuthFailure, mode: LoginMode): string {
  if (result.error === "NETWORK") return COPY.network;
  if (result.error === "TIMEOUT") return COPY.timeout;
  if (result.noSession) return COPY.noSession;
  if (result.status !== undefined && result.status >= 500) return COPY.unavailable;
  return mode === "family" ? COPY.expiredFamily : COPY.expiredGuest;
}
