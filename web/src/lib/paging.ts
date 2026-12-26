/**
 * Paging helpers for the flat library (W2.1.2).
 *
 * The server counts the whole library in `total`. Loading stops when every
 * counted file is loaded, not when `page * per_page` reaches the total
 * (audit C1).
 */

/** True while more pages exist. `null` total means the first response is not in yet. */
export function hasMorePages(loaded: number, total: number | null): boolean {
  return total === null || loaded < total;
}

/** Append files whose ids are not already loaded, keeping the order given. */
export function mergeUniqueById<T extends { id: number }>(prev: T[], next: T[]): T[] {
  if (next.length === 0) return prev;
  const seen = new Set(prev.map((f) => f.id));
  const fresh = next.filter((f) => !seen.has(f.id));
  return fresh.length ? [...prev, ...fresh] : prev;
}
