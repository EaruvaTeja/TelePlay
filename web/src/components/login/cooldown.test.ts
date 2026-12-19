import { describe, expect, it } from "vitest";
import { activeLoginCooldown } from "./cooldown";

// T-U1.2.1-03: a remount after the server's window has passed starts with no countdown.
describe("activeLoginCooldown", () => {
  const now = 1_000_000;

  it("keeps a deadline that is still in the future", () => {
    expect(activeLoginCooldown({ until: now + 5_000, seconds: 5 }, now)).toEqual({ until: now + 5_000, seconds: 5 });
  });

  it("drops a deadline that has passed, so a later mount shows no countdown", () => {
    expect(activeLoginCooldown({ until: now - 1, seconds: 42 }, now)).toBeNull();
    expect(activeLoginCooldown({ until: now, seconds: 42 }, now)).toBeNull();
  });

  it("is empty without a cooldown", () => {
    expect(activeLoginCooldown(null, now)).toBeNull();
    expect(activeLoginCooldown(undefined, now)).toBeNull();
  });
});
