import { describe, expect, it } from "vitest";
import { COPY } from "../../components/login/loginText";
// W6.5.1: every sign-in message is the design's text, verbatim. The design file is the source.
// Vite imports the file as text (?raw), so the test needs no Node built-ins.
import design from "../../../../design/hearth-login-v2.html?raw";

describe("sign-in copy matches design/hearth-login-v2.html", () => {
  it.each([
    ["expiredFamily", COPY.expiredFamily],
    ["expiredGuest", COPY.expiredGuest],
    ["unavailable", COPY.unavailable],
    ["noSession", COPY.noSession],
    ["network", COPY.network],
    ["hintFamily", COPY.hintFamily],
    ["hintGuest", COPY.hintGuest],
  ])("%s is written in the design", (_name, text) => {
    expect(design).toContain(text);
  });

  it("the cooldown message uses the design's wording with the same seconds", () => {
    expect(design).toContain("Too many attempts. Try again in ");
    expect(design).toContain(" seconds.");
    expect(COPY.cooldown(42)).toBe("Too many attempts. Try again in 42 seconds.");
    expect(COPY.cooldown(1)).toBe("Too many attempts. Try again in 1 second.");
  });
});
