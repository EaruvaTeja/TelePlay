import { useEffect } from "react";

// Page-level settings of the home design (design/hearth-home-v6.html). The design sets the root
// font size by breakpoint, so every rem size on the screen depends on it, and it draws no reserved
// scrollbar gutter. Both are applied while the home screen is mounted and restored on unmount.

export function homeRootFontSize(): string {
  const at = (query: string) => window.matchMedia(query).matches;
  if (at("(min-width: 100rem)")) return "24px";
  if (at("(min-width: 90rem)")) return "20px";
  if (at("(min-width: 60rem)")) return "18px";
  return "16px";
}

export function useDesignPage(): void {
  useEffect(() => {
    const html = document.documentElement;
    const previousSize = html.style.fontSize;
    const previousGutter = html.style.scrollbarGutter;
    html.style.scrollbarGutter = "auto";
    const apply = () => { html.style.fontSize = homeRootFontSize(); };
    apply();
    window.addEventListener("resize", apply);
    return () => {
      window.removeEventListener("resize", apply);
      html.style.fontSize = previousSize;
      html.style.scrollbarGutter = previousGutter;
    };
  }, []);
}
