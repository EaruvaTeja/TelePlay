// The sign-in screen's rate-limit countdown (U1.2.1). It is an absolute deadline taken from the
// server's retry_after_seconds, so a screen that mounts after the deadline shows no countdown.
export interface LoginCooldown {
  until: number; // epoch milliseconds
  seconds: number; // the server's full wait, for the meter
}

export function activeLoginCooldown(
  initial: LoginCooldown | null | undefined,
  now: number,
): LoginCooldown | null {
  return initial && initial.until > now ? initial : null;
}
