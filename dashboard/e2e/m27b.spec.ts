import { expect, test } from '@playwright/test';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startBroker } from '../../tools/sim/src/broker';
import type { Broker } from '../../tools/sim/src/broker';
import { loadConfig } from '../../brain/src/config';
import { chat } from '../../brain/src/llm';
import type { ChatFn } from '../../brain/src/agent';
import { startBrain } from '../../brain/src/service';
import type { Brain } from '../../brain/src/service';
import { T, noHorizontalScroll, shot, toast, watch } from './helpers';

/**
 * Brief 0029 T3: the Console's Teach objects against a real brain (database on disk, so the teach photos are kept) and a
 * fake vega-vision (snapshot, what it learned, reload). The vision model's check marks every new teach photo unclear.
 */
const TOKEN = 'e2e-console-token-0123456789';
const DESK = fileURLToPath(new URL('../../brain/fixtures/desk.jpg', import.meta.url));
let broker: Broker;
let brain: Brain;
let vision: Server;
let port: number;
let dir: string;
let reloads = 0;

const LEARNED = { enabled: true, learning: false, threshold: 0.6, objects: [{ label: 'Cốc của tôi', parent: 'Cốc', photos: 3, used: 3 }, { label: 'Ví', parent: null, photos: 0, used: 0 }] };

function photo(set: string, label: string, ts: number, unclear?: string): void {
  const folder = join(dir, 'vision-set', set, label);
  mkdirSync(folder, { recursive: true });
  cpSync(DESK, join(folder, `${ts}.jpg`));
  if (unclear) writeFileSync(join(folder, `${ts}.unclear`), unclear);
}

test.beforeEach(async () => {
  reloads = 0;
  dir = mkdtempSync(join(tmpdir(), 'm27b-'));
  for (const ts of [1, 2, 3]) photo('teach', 'Cốc của tôi', ts);
  photo('teach', 'Ví', 1, 'too dark');
  photo('test', 'Ví', 1);
  vision = createServer((req, res) => {
    if (req.url === '/snapshot') return res.writeHead(200, { 'Content-Type': 'image/jpeg' }).end(readFileSync(DESK));
    if (req.url === '/teach') return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(LEARNED));
    if (req.url === '/teach/reload' && req.method === 'POST') return (reloads++, res.writeHead(202).end('{"started": true}'));
    res.writeHead(404).end();
  });
  await new Promise<void>((r) => vision.listen(0, '127.0.0.1', r));
  broker = await startBroker({ port: 0, wsPort: 0 });
  // the vision model finds every new teach photo unclear; everything else is the ordinary mock
  const check: ChatFn = async (p, req, o) =>
    String(req.messages[0]?.content).includes('teaching a home camera') ? { message: { role: 'assistant', content: '{"ok": false, "why": "blurred"}' }, usage: { in: 1, out: 1 } } : chat(p, req, o);
  const config = loadConfig({
    MQTT_URL: `mqtt://127.0.0.1:${broker.port}`,
    LLM_ROUTER: 'mock',
    LLM_VISION: 'mock',
    BRAIN_DB: join(dir, 'brain.db'),
    VOICE_PORT: '0',
    CONSOLE_TOKEN: TOKEN,
    CAMERA_DEVICE: dir, // only checked for presence
    VISION_URL: `http://127.0.0.1:${(vision.address() as { port: number }).port}`,
  });
  brain = startBrain(config, { chat: check });
  port = (await brain.voicePort)!;
});

test.afterEach(async () => {
  await brain.stop().catch(() => {});
  await broker.close().catch(() => {});
  vision.close();
  rmSync(dir, { recursive: true, force: true });
});

test('0029 T3 admin › Trí nhớ › Dạy đồ vật: kind, used and unclear photos, delete unclear, learn again, delete an object', async ({ page }) => {
  const w = await watch(page);
  await page.route('**/config.js', (r) => r.fulfill({ contentType: 'application/javascript', body: `window.__VEGA__ = { consoleToken: "${TOKEN}" };` }));
  await page.route('**/api/**', async (route) => {
    const u = new URL(route.request().url());
    try {
      await route.fulfill({ response: await route.fetch({ url: `http://127.0.0.1:${port}${u.pathname}${u.search}` }) });
    } catch {
      await route.abort().catch(() => {}); // a render after the test stopped the brain
    }
  });
  const row = (text: string) => page.locator('tr', { hasText: text });
  const cells = async (text: string) => (await row(text).locator('td').allInnerTexts()).slice(0, 6);

  const toasted = (text: string) => expect(toast(page, text)).toBeVisible({ timeout: T(3000) });
  await page.goto('/admin.html#memory');
  await expect(row('Cốc của tôi')).toBeVisible({ timeout: T(4000) });
  expect(await cells('Cốc của tôi')).toEqual(['Cốc của tôi', 'Cốc', '3', '3', '0', '0']);
  expect(await cells('Ví')).toEqual(['Ví', 'không có (cả khung hình)', '1', '0', '1', '1']);
  await shot(page, 'm27b/teach-objects');

  // a new teach photo: taken from vega-vision, checked by the vision model (unclear), then vega-vision learns again
  await page.getByLabel('Tên đồ vật').fill('Ví');
  await page.getByRole('button', { name: 'Chụp để dạy' }).click();
  await toasted('Ví: 2 ảnh để dạy.');
  await expect.poll(() => reloads, { timeout: T(3000) }).toBe(1);
  await expect.poll(() => readdirSync(join(dir, 'vision-set', 'teach', 'Ví')).filter((f) => f.endsWith('.unclear')).length, { timeout: T(3000) }).toBe(2);

  await page.reload();
  await expect.poll(() => cells('Ví'), { timeout: T(3000) }).toEqual(['Ví', 'không có (cả khung hình)', '2', '0', '2', '1']);
  await row('Ví').getByRole('button', { name: 'Xoá ảnh mờ' }).click();
  await toasted('Ví: đã xoá 2 ảnh mờ.');
  expect(readdirSync(join(dir, 'vision-set', 'teach', 'Ví'))).toEqual([]);

  await page.getByRole('button', { name: 'Học lại' }).click();
  await toasted('Đang học lại các ảnh dạy.');
  // deleting an object asks first (brief 0034 B4): "Thôi" keeps it, "Xoá" deletes it
  await row('Cốc của tôi').getByRole('button', { name: 'Xoá', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Thôi' }).click();
  expect(existsSync(join(dir, 'vision-set', 'teach', 'Cốc của tôi'))).toBe(true);
  await row('Cốc của tôi').getByRole('button', { name: 'Xoá', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Xoá', exact: true }).click();
  await toasted('Cốc của tôi: đã xoá 3 ảnh.');
  expect(existsSync(join(dir, 'vision-set', 'teach', 'Cốc của tôi'))).toBe(false);
  expect(reloads).toBe(4); // the photo, delete unclear, the button, delete the object

  await page.setViewportSize({ width: 390, height: 800 });
  await page.reload();
  await expect(row('Ví')).toBeVisible({ timeout: T(3000) });
  await noHorizontalScroll(page);
  expect(w.errors).toEqual([]);
  expect(w.external).toEqual([]);
});
