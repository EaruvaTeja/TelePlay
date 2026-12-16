import { useEffect, useState } from "react";
import { api, resolveApiUrl } from "./api";

/**
 * Thumbnail blob URLs, least recently used first (W2.2.1, W2.2.2).
 * Hits move the entry to the end; the oldest entry past THUMB_CACHE_MAX is revoked.
 */
export const THUMB_CACHE_MAX = 128;
const thumbCache = new Map<number, string>();

function touch(fileId: number, url: string) {
  thumbCache.delete(fileId);
  thumbCache.set(fileId, url);
  if (thumbCache.size > THUMB_CACHE_MAX) {
    const oldest = thumbCache.keys().next().value as number;
    const oldUrl = thumbCache.get(oldest);
    if (oldUrl) URL.revokeObjectURL(oldUrl);
    thumbCache.delete(oldest);
  }
}

/** Test helper: how many thumbnails are cached. */
export const thumbCacheSize = () => thumbCache.size;
/** Test helper: empty the cache. */
export const resetThumbCache = () => {
  for (const u of thumbCache.values()) URL.revokeObjectURL(u);
  thumbCache.clear();
};

/**
 * Loads the card thumbnail from the payload's `thumbnail_url`. A null url makes no request
 * (the Thumbnails switch is off, or the file has none). A failed request shows the generated
 * art (null) with no toast and no retry.
 */
export function useThumbnail(fileId: number, url?: string | null): string | null {
  const [src, setSrc] = useState<string | null>(() => thumbCache.get(fileId) ?? null);

  useEffect(() => {
    let live = true;
    const cached = thumbCache.get(fileId);
    if (cached) {
      touch(fileId, cached);
      setSrc(cached);
      return;
    }
    if (!url) {
      setSrc(null);
      return;
    }
    api
      .get(resolveApiUrl(url), { responseType: "blob" })
      .then(({ data }) => {
        if (!live) return;
        const u = URL.createObjectURL(data as Blob);
        touch(fileId, u);
        setSrc(u);
      })
      .catch(() => {
        if (live) setSrc(null);
      });
    return () => {
      live = false;
    };
  }, [fileId, url]);

  return src;
}
