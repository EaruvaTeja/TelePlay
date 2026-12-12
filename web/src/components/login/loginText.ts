// Shared sign-in helpers, moved unchanged from App.tsx (E2). Used by the sign-in screen and the app.
export type LoginMode = "family" | "guest";

export const CODE_LENGTH: Record<LoginMode, number> = { family: 8, guest: 6 };

export function humanizeRetry(seconds: number): string {
  const total = Math.max(1, Math.ceil(seconds));
  if (total < 60) return `${total} ${total === 1 ? "second" : "seconds"}`;
  if (total < 3600) {
    const minutes = Math.ceil(total / 60);
    return `${minutes} ${minutes === 1 ? "minute" : "minutes"}`;
  }
  const hours = Math.floor(total / 3600);
  const minutes = Math.ceil((total % 3600) / 60);
  const hourText = `${hours} ${hours === 1 ? "hour" : "hours"}`;
  return minutes
    ? `${hourText} ${minutes} ${minutes === 1 ? "minute" : "minutes"}`
    : hourText;
}
