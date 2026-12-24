import { test } from '@playwright/test';
// CI PROBE ONLY (throwaway branch): the smoke @1440 walk, logging what each scene gets, for three loop variants.
const SCENES = ['idle', 'listen', 'think', 'research', 'locate', 'vision', 'briefing', 'focus', 'alert', 'success', 'sleep', 'media'];
test.use({ reducedMotion: 'reduce' });
for (const [i, variant] of ['stop', 'keep20', 'keep60', 'stop', 'keep20', 'keep60', 'stop', 'keep20', 'keep60'].entries()) {
  test(`walk 1440 lite loop=${variant} #${i}`, async ({ page }) => {
    test.setTimeout(240_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/?quality=lite&loopdbg=${variant}`);
    await page.waitForTimeout(3000);
    const line: string[] = [];
    for (const s of SCENES) {
      await page.evaluate((m) => (location.hash = `#${m}`), s);
      await page.waitForTimeout(2800);
      const r = await page.evaluate(() => new Promise<string>((done) => {
        let frames = 0, live = true; const h0 = (window as any).__hudFrames || 0;
        const d = () => { frames++; if (live) requestAnimationFrame(d); };
        requestAnimationFrame(d);
        const t0 = performance.now();
        const poll = () => {
          if (frames >= 2 && performance.now() - t0 >= 300) { live = false; done(`${Math.round(performance.now() - t0)}ms/${frames}f/hud${((window as any).__hudFrames || 0) - h0}`); }
          else if (performance.now() - t0 > 8000) { live = false; done(`STALL ${frames}f/hud${((window as any).__hudFrames || 0) - h0}`); }
          else setTimeout(poll, 50);
        };
        poll();
      }));
      line.push(`${s}:${r}`);
    }
    console.log(`PROBE loop=${variant} ${line.join(' ')}`);
  });
}
