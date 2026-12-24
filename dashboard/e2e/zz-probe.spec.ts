import { test } from '@playwright/test';
// CI PROBE ONLY (throwaway branch): the smoke @1440 walk, logging what each scene gets, for three loop variants.
const SCENES = ['idle', 'listen', 'think', 'research', 'locate', 'vision', 'briefing'];
test.use({ reducedMotion: 'reduce' });
const V = ['lite:fix', 'lite:fixrb8', 'full:none', 'full:fixrb8'];
for (const [i, variant] of [...V, ...V, ...V, ...V, ...V, ...V].entries()) {
  test(`walk 1440 dbg=${variant} #${i}`, async ({ page }) => {
    test.setTimeout(400_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/?quality=${variant.split(':')[0]}&dbg=${variant.split(':')[1]}`);
    await page.waitForTimeout(3000);
    const line: string[] = [];
    for (const s of SCENES.filter((x) => !(variant === 'novis' && x === 'vision'))) {
      await page.evaluate((m) => (location.hash = `#${m}`), s);
      await page.waitForTimeout(2800);
      const r = await page.evaluate(() => new Promise<string>((done) => {
        let frames = 0, live = true; const h0 = (window as any).__hudFrames || 0;
        const d = () => { frames++; if (live) requestAnimationFrame(d); };
        requestAnimationFrame(d);
        const t0 = performance.now();
        const poll = () => {
          if (frames >= 2 && performance.now() - t0 >= 300) { live = false; done(`${Math.round(performance.now() - t0)}ms/${frames}f/hud${((window as any).__hudFrames || 0) - h0}`); }
          else if (performance.now() - t0 > 40000) { live = false; done(`STALL ${frames}f/hud${((window as any).__hudFrames || 0) - h0}`); }
          else setTimeout(poll, 50);
        };
        poll();
      }));
      line.push(`${s}:${r}`);
    }
    console.log(`PROBE dbg=${variant} ${line.join(' ')}`);
  });
}
