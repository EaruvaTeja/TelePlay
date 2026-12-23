/**
 * U2.4.4 (O-47): the one playback speed list. The player's speed menu, its keyboard steps and the
 * saved preference (store.ts) all read it, so a speed the menu offers is always a speed that is kept.
 * Before this, store.ts had its own list without 1.1× and 1.2×, so a saved 1.1× was reset to 1×.
 */
export const PLAYBACK_SPEEDS: readonly number[] = [0.5, 0.75, 1, 1.1, 1.2, 1.25, 1.5, 1.75, 2];

export function isPlaybackSpeed(rate: unknown): rate is number {
  return typeof rate === "number" && PLAYBACK_SPEEDS.includes(rate);
}
