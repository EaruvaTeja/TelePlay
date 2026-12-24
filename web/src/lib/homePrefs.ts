import { useEffect, useLayoutEffect, useState } from "react";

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

/** O-40 (owner, 22-12-2026): dark is the default on every visit, login and logout. The choice is kept in
 *  localStorage (`hearth_theme`) so other open tabs follow a change; a new tab starts dark (index.html). */
export function applyTheme(theme: Theme): void {
  document.documentElement.dataset.theme = theme;
}

/** O-42 (owner, 22-12-2026): the sign-in screen starts light on every visit. Its own choice (top-bar button)
 *  is kept per tab only, so it never changes the home theme. */
const LOGIN_THEME_KEY = "hearth_login_theme";
export function readLoginTheme(): Theme {
  try {
    return sessionStorage.getItem(LOGIN_THEME_KEY) === "dark" ? "dark" : "light";
  } catch {
    return "light";
  }
}
export function writeLoginTheme(theme: Theme): void {
  try {
    sessionStorage.setItem(LOGIN_THEME_KEY, theme);
  } catch {
    /* private mode: the choice lasts for this screen only */
  }
}
export function clearLoginTheme(): void {
  try {
    sessionStorage.removeItem(LOGIN_THEME_KEY);
  } catch {
    /* nothing stored */
  }
}

/** Login and logout start the next session in dark. */
export function resetThemeToDark(): void {
  writeKey(THEME_KEY, "dark");
  applyTheme("dark");
}

/** The theme is set on <html data-theme> before render (index.html), so the first render already matches it.
 *  A change saved by another tab is applied here (storage event). */
export function useThemePref(): [Theme, (theme: Theme) => void] {
  const [theme, setThemeState] = useState<Theme>(() =>
    document.documentElement.dataset.theme === "light" ? "light" : "dark",
  );
  // Layout effect: the attribute is set before the browser paints, so the theme never flashes.
  useLayoutEffect(() => {
    applyTheme(theme);
  }, [theme]);
  useEffect(() => {
    const syncFromOtherTab = (event: StorageEvent) => {
      if (event.key === THEME_KEY || event.key === null) {
        setThemeState(event.newValue === "light" ? "light" : "dark");
      }
    };
    window.addEventListener("storage", syncFromOtherTab);
    return () => window.removeEventListener("storage", syncFromOtherTab);
  }, []);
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
