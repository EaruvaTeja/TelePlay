import { useEffect } from "react";

// Page-level setting of the home design (the V2 design). The design keeps the browser's
// default root font size (16px at every width, so rem sizes match the design) and draws no reserved
// scrollbar gutter. The gutter is applied while the home screen is mounted and restored on unmount.

export function useDesignPage(): void {
  useEffect(() => {
    const html = document.documentElement;
    const previousGutter = html.style.scrollbarGutter;
    html.style.scrollbarGutter = "auto";
    return () => {
      html.style.scrollbarGutter = previousGutter;
    };
  }, []);
}
