import type { Page } from '@playwright/test';

// E2 verification helper: the share of pixels that differ between two PNGs. Computed in the
// browser with canvas, so the suite needs no extra image library. A pixel counts as different
// when any colour channel differs by more than `threshold` (0-255).
export async function diffRatio(page: Page, a: Buffer, b: Buffer, threshold = 24): Promise<number> {
  return page.evaluate(
    async ({ aDataUrl, bDataUrl, threshold }) => {
      const load = (src: string) =>
        new Promise<HTMLImageElement>((resolve, reject) => {
          const img = new Image();
          img.onload = () => resolve(img);
          img.onerror = reject;
          img.src = src;
        });
      const [ia, ib] = await Promise.all([load(aDataUrl), load(bDataUrl)]);
      if (ia.width !== ib.width || ia.height !== ib.height) return 1; // different sizes: fail
      const read = (img: HTMLImageElement) => {
        const c = document.createElement('canvas');
        c.width = img.width;
        c.height = img.height;
        const g = c.getContext('2d');
        if (!g) throw new Error('no 2d context');
        g.drawImage(img, 0, 0);
        return g.getImageData(0, 0, c.width, c.height).data;
      };
      const da = read(ia);
      const db = read(ib);
      let differing = 0;
      const total = ia.width * ia.height;
      for (let i = 0; i < da.length; i += 4) {
        const dr = Math.abs(da[i] - db[i]);
        const dg = Math.abs(da[i + 1] - db[i + 1]);
        const dbb = Math.abs(da[i + 2] - db[i + 2]);
        if (dr > threshold || dg > threshold || dbb > threshold) differing++;
      }
      return differing / total;
    },
    {
      aDataUrl: `data:image/png;base64,${a.toString('base64')}`,
      bDataUrl: `data:image/png;base64,${b.toString('base64')}`,
      threshold,
    },
  );
}

// Seeded Math.random, so the background chip labels are the same in the design and in the app.
export const SEEDED_RANDOM = `(() => {
  let s = 20241211;
  Math.random = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
})();`;
