import { describe, expect, it } from "vitest";
import { COPY } from "./loginText";

// T-U1.2.4-01: one source for all sign-in copy, no unused copy, no unused exports.
// The sources are read at build time (Vite ?raw), so this needs no Node modules.
const sources = import.meta.glob("../../**/*.{ts,tsx}", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const isTest = (path: string) => /\.test\.tsx?$/.test(path);
// keys are relative to this file: "./" is this folder (src/components/login), "../../" is src
const FILES = {
  loginScreen: "./LoginScreen.tsx",
  loginText: "./loginText.ts",
  app: "../../App.tsx",
  api: "../../lib/api.ts",
} as const;
const fileOf = (key: keyof typeof FILES) => {
  const source = sources[FILES[key]];
  if (source === undefined) throw new Error(`source not found: ${FILES[key]}`);
  return source;
};

// every leaf string in COPY, with its dotted path (e.g. "labels.home")
function leaves(obj: Record<string, unknown>, prefix = ""): string[] {
  return Object.entries(obj).flatMap(([k, v]) => {
    const path = prefix ? `${prefix}.${k}` : k;
    return typeof v === "string" ? [path] : leaves(v as Record<string, unknown>, path);
  });
}

describe("sign-in copy has one source", () => {
  // words that were hard-coded in the screen or App before U1.2.4
  const hardCoded = [
    "Sign in to Hearth", "Enter the code from", "Family code", "Guest PIN", "Hearth home",
    "Enter your code", "Sign-in type", "Keypad", "Clear code", "Delete last digit", "Sign in\"",
    "No code yet", "video library.", "Two devices can stream", "Welcome home", "Signing you in",
    "Opening your home", "Could not verify", "Signing in…",
  ];

  it("the screen and App contain none of the sign-in words as literals", () => {
    for (const source of [fileOf("loginScreen"), fileOf("app")]) {
      for (const phrase of hardCoded) {
        expect(source.includes(phrase), `found literal "${phrase}"`).toBe(false);
      }
    }
  });

  it("every COPY string is used by some source file (no unused copy)", () => {
    const all = Object.keys(sources).filter((p) => !isTest(p)).map((p) => sources[p]).join("\n");
    const unused = leaves(COPY as unknown as Record<string, unknown>).filter((path) => !all.includes(`COPY.${path}`));
    expect(unused).toEqual([]);
  });

  it("helpers only used inside loginText.ts are not exported", () => {
    expect(fileOf("loginText")).not.toMatch(/export function humanizeRetry/);
  });

  it("the login request limit is not exported (only api.ts uses it)", () => {
    expect(fileOf("api")).not.toMatch(/export const LOGIN_REQUEST_TIMEOUT_MS/);
  });
});
