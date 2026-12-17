// Shared sign-in helpers, moved unchanged from App.tsx (E2). Used by the sign-in screen and the app.
export type LoginMode = "family" | "guest";

export const CODE_LENGTH: Record<LoginMode, number> = { family: 8, guest: 6 };

// W6.4.1: the design (design/hearth-login-v2.html) gives every wait in seconds.
export function humanizeRetry(seconds: number): string {
  const total = Math.max(1, Math.ceil(seconds));
  return `${total} ${total === 1 ? "second" : "seconds"}`;
}

// The screen's copy, exactly as design/hearth-login-v2.html writes it (checked by loginCopy.test.ts).
export const COPY = {
  expiredFamily: "That code didn't work. Check the latest message from the bot.",
  expiredGuest: "That PIN didn't work. Ask the family for a new one.",
  unavailable: "Hearth is unavailable right now. Try again in a moment.",
  noSession: "Hearth could not start a session. Please try again.",
  network: "Can't reach Hearth right now. Check your connection and try again.",
  cooldown: (seconds: number) => `Too many attempts. Try again in ${humanizeRetry(seconds)}.`,
  hintFamily: "Family codes expire in 5 minutes.",
  hintGuest: "Guest PINs last 24 hours and can only play.",
};
