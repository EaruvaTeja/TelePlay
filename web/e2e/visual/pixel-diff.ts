// Seeded Math.random, so the background chip labels are the same in the design and in the app.
export const SEEDED_RANDOM = `(() => {
  let s = 20241211;
  Math.random = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
})();`;
