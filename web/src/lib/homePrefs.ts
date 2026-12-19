import { useEffect, useState } from "react";

// Per-browser viewing preferences for the home screen (plan section 6). Only these two keys exist.
// Storage can be unavailable (private mode): reads then fall back to the default, writes are skipped.

export type Theme = "light" | "dark";

const THEME_KEY = "hearth_theme";
const THUMBS_KEY = "hearth_thumbs";
export const THUMBS_PREF_EVENT = "hearth:thumbnails-pref-change";

function readKey(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeKey(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* private mode: the choice lasts for this page only */
  }
}

/** Dark is the default (owner decision, 2026-12-17; the v2 design opens dark). The choice is applied to <html data-theme="dark"> (tokens in index.css). */
export function useThemePref(): [Theme, (theme: Theme) => void] {
  const [theme, setThemeState] = useState<Theme>(() =>
    readKey(THEME_KEY) === "light" ? "light" : "dark",
  );
  useEffect(() => {
    const root = document.documentElement;
    if (theme === "dark") root.dataset.theme = "dark";
    else delete root.dataset.theme;
  }, [theme]);
  const setTheme = (next: Theme) => {
    writeKey(THEME_KEY, next);
    setThemeState(next);
  };
  return [theme, setTheme];
}

/** Thumbnails are on by default (decision D5). Off shows the generated artwork and fetches nothing. */
export function useThumbsPref(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState<boolean>(() => readKey(THUMBS_KEY) !== "off");

  useEffect(() => {
    const syncPreference = (event: Event) => {
      const value = (event as CustomEvent<boolean>).detail;
      if (typeof value === "boolean") setOn(value);
    };
    window.addEventListener(THUMBS_PREF_EVENT, syncPreference);
    return () => window.removeEventListener(THUMBS_PREF_EVENT, syncPreference);
  }, []);

  const set = (value: boolean) => {
    writeKey(THUMBS_KEY, value ? "on" : "off");
    setOn(value);
    window.dispatchEvent(new CustomEvent(THUMBS_PREF_EVENT, { detail: value }));
  };
  return [on, set];
}
