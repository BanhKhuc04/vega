import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { watch } from './helpers';

/** A cheap fingerprint of the camera canvas: how many sampled pixels are lit, and a checksum of them. */
const feed = (page: Page) =>
  page.evaluate(() => {
    const c = document.getElementById('feed') as HTMLCanvasElement;
    const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
    let lit = 0, sum = 0, n = 0;
    for (let i = 0; i < d.length; i += 4 * 97) { n++; if (d[i]! + d[i + 1]! + d[i + 2]! > 30) lit++; sum = (sum * 31 + d[i]! + d[i + 1]! * 7 + d[i + 2]! * 13) % 1_000_000_007; }
    return { lit: lit / n, sum };
  });

// The camera scene draws, and keeps drawing, in the normal tier and in the css tier (which takes the 5 fps path).
for (const q of ['', 'css']) {
  test(`#vision draws the camera and keeps moving${q ? ` at ?quality=${q}` : ' (normal tier)'}`, async ({ page }) => {
    const w = await watch(page);
    await page.goto(`/${q ? `?quality=${q}` : ''}#vision`);
    await expect(page.locator('#app')).toHaveAttribute('data-mode', 'vision');
    await page.waitForTimeout(2000);
    const a = await feed(page);
    await page.waitForTimeout(1500);
    const b = await feed(page);
    expect(a.lit, 'canvas must not be empty').toBeGreaterThan(0.5);
    expect(b.sum, 'canvas must change between two moments').not.toBe(a.sum);
    expect(w.errors).toEqual([]);
  });
}
