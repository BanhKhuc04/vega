import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { startBroker } from '../../tools/sim/src/broker';
import type { Broker } from '../../tools/sim/src/broker';
import { runSim } from '../../tools/sim/src/simlib';
import type { Sim } from '../../tools/sim/src/simlib';
import { loadConfig } from '../../brain/src/config';
import { startBrain } from '../../brain/src/service';
import type { Brain } from '../../brain/src/service';
import { T, watch } from './helpers';

/** The PC app's page (brief 0048, /desk.html) against a real brain. The shell's bridge is a stand-in; the real window is checked by hand. */
const TOKEN = 'e2e-console-token-0123456789';
let broker: Broker;
let sim: Sim;
let brain: Brain;
let port: number;

test.beforeEach(async () => {
  broker = await startBroker({ port: 0, wsPort: 0 });
  const url = `mqtt://127.0.0.1:${broker.port}`;
  sim = await runSim({ url, intervalMs: 60_000, piIntervalMs: 60_000, initialCi: 'none', sceneRule: false });
  brain = startBrain(loadConfig({ MQTT_URL: url, LLM_ROUTER: 'mock', BRAIN_DB: ':memory:', VOICE_PORT: '0', CONSOLE_TOKEN: TOKEN }));
  port = (await brain.voicePort)!;
  await expect.poll(() => brain.registry.switches().length, { timeout: 5000 }).toBe(2);
});
test.afterEach(async () => {
  await brain.stop().catch(() => {});
  await sim.stop().catch(() => {});
  await broker.close().catch(() => {});
});

/** Opens the page as nginx serves it: `api` false answers 502 like a brain that is down; `mqtt` false has no broker. */
async function open(page: Page, hash = '', { api = true, mqtt = true } = {}) {
  const w = await watch(page);
  await page.route('**/config.js', (r) => r.fulfill({ contentType: 'application/javascript', body: `window.__VEGA__ = { consoleToken: "${TOKEN}" };` }));
  await page.route('**/api/**', async (route) => {
    if (!api) return route.fulfill({ status: 502, body: 'bad gateway' });
    const u = new URL(route.request().url());
    try {
      await route.fulfill({ response: await route.fetch({ url: `http://127.0.0.1:${port}${u.pathname}${u.search}` }) });
    } catch {
      await route.fulfill({ status: 502 }).catch(() => {}); // the brain or the page went away meanwhile (the end of a test)
    }
  });
  await page.goto(`/desk.html${mqtt ? `?source=mqtt&mqtt=${encodeURIComponent(`ws://127.0.0.1:${broker.wsPort}`)}` : ''}${hash}`);
  return w;
}
/** The stand-in for pc-agent's shell: records what the page asks for in `window.calls`. */
const shell = (page: Page) =>
  page.addInitScript(() => {
    const calls: unknown[][] = [];
    const call = (n: string) => (...a: unknown[]) => void calls.push([n, ...a]);
    Object.assign(window, { calls });
    window.vegaDesk = { version: 1, talkKey: 'Ctrl+Alt+N', voice: async () => ({ state: 'idle' }), stop: call('stop'), talk: call('talk'), mic: call('mic'), back: call('back'), full: call('full'), notify: call('notify'), settings: call('settings') };
  });
const calls = (page: Page) => page.evaluate(() => (window as unknown as { calls: unknown[][] }).calls);
const voice = (page: Page, detail: object) => page.evaluate((d) => void window.dispatchEvent(new CustomEvent('vega:voice', { detail: d })), detail);
const card = (page: Page, name: string) => page.getByRole('region', { name });
const box = (page: Page) => page.getByRole('textbox').or(page.getByRole('combobox')).first();
async function ask(page: Page, text: string) {
  await box(page).fill(text);
  await box(page).press('Enter');
}

test('Hôm nay: classes, deadlines and spending come from the brain, whatever markup they hold', async ({ page }) => {
  const day = new Date().getDay();
  const said = async (text: string) => (await (await fetch(`http://127.0.0.1:${port}/api/command`, { method: 'POST', headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' }, body: JSON.stringify({ text }) })).json()) as { answer: string };
  await said(`${day ? `thứ ${day + 1}` : 'chủ nhật'} tiết 1-3 <b>Giải tích</b> phòng D9`);
  await said('ăn trưa 35k');
  const w = await open(page);
  await expect(card(page, 'Lớp hôm nay')).toContainText('<b>Giải tích</b>', { timeout: T(6000) }); // shown as text
  await expect(page.locator('main b', { hasText: /^Giải tích$/ })).toHaveCount(0);
  await expect(card(page, 'Lớp hôm nay')).toContainText('phòng D9');
  await expect(card(page, 'Hạn sắp tới')).toContainText('Không có hạn nào');
  await expect(page.getByRole('region', { name: /^Chi tiêu tháng/ })).toContainText('35.000 đ');
  await expect(page.getByRole('button', { name: 'Tắt mic' })).toHaveCount(0); // a browser has no shell
  expect(w.errors).toEqual([]);
  expect(w.external).toEqual([]);
});

test('no data: every card says "—" and why, and nothing shows a sample value', async ({ page }) => {
  await open(page, '', { api: false, mqtt: false });
  await expect(card(page, 'Lớp hôm nay')).toContainText('—', { timeout: T(6000) });
  for (const name of ['Việc tiếp theo', 'Hạn sắp tới', 'Máy tính']) await expect(card(page, name), name).toContainText('—');
  await expect(card(page, 'Nhà')).toHaveCount(0); // no board has spoken: no card
  await expect(page.getByRole('region', { name: /^Chi tiêu tháng/ })).toContainText('—');
  await expect(page.getByRole('main')).not.toContainText(/\d+(,\d)? ?(°C|%|ppm|GB)|\d đ\b/);
  await ask(page, 'mấy giờ rồi');
  await expect(box(page)).toHaveValue('mấy giờ rồi'); // not sent, so it is not lost
});

test('Trò chuyện: the answer says no AI wrote it, and it is still there after a reload', async ({ page }) => {
  await open(page, '#tro-chuyen');
  const log = page.getByRole('log');
  await expect(log).toContainText('Chưa có câu nào', { timeout: T(6000) });
  await ask(page, 'mấy giờ rồi');
  await expect(log).toContainText('Bây giờ là', { timeout: T(6000) });
  await expect(log).toContainText('Không AI', { timeout: T(6000) });
  const logged = (await (await fetch(`http://127.0.0.1:${port}/api/commands`, { headers: { authorization: `Bearer ${TOKEN}` } })).json()) as unknown;
  expect(JSON.stringify(logged)).toContain('"id":"APP-'); // counted apart from the dashboard's own commands (UI-)
  await page.reload();
  await expect(log).toContainText('Bây giờ là', { timeout: T(6000) });
  await expect(log).toContainText('Không AI');
});

test('a dangerous command: the box stands on Huỷ, Enter cancels, and the shell is told to show itself', async ({ page }) => {
  await shell(page);
  await open(page, '#tro-chuyen');
  await expect(page.getByRole('log')).toContainText('Chưa có câu nào', { timeout: T(6000) });
  await ask(page, 'khoá máy tính');
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Khoá máy tính?', { timeout: T(6000) });
  await expect(dialog.getByRole('button', { name: 'Huỷ' })).toBeFocused();
  expect((await calls(page)).map((c) => c[0])).toContain('notify');
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('log')).toContainText('Đã huỷ', { timeout: T(6000) });
});

test('the voice follows the orb: listening, thinking, speaking, the countdown, idle; Nói, Dừng and Esc reach the shell', async ({ page }) => {
  await shell(page);
  await open(page, '#tro-chuyen');
  const panel = page.getByRole('region', { name: 'Giọng nói' });
  await expect(panel).toContainText('Ctrl+Alt+N');
  await panel.getByRole('button', { name: 'Nói' }).click();
  for (const [state, text] of [['listening', 'Đang nghe'], ['thinking', 'Đang nghĩ'], ['speaking', 'Đang trả lời']] as const) {
    await voice(page, { state });
    await expect(panel).toContainText(text);
  }
  await panel.getByRole('button', { name: 'Dừng' }).click();
  await voice(page, { state: 'ready', until: (await page.evaluate(() => Date.now())) + 6000 });
  await expect(panel).toContainText(/Sẵn sàng · 0:0[4-6]/);
  await voice(page, { state: 'idle' });
  await expect(panel).toContainText('Nghỉ');
  await panel.getByRole('button', { name: 'Tắt mic' }).click();
  await voice(page, { state: 'muted' });
  await expect(panel).toContainText('Mic tắt');
  await expect(panel.getByRole('button', { name: 'Nói' })).toBeDisabled();
  await panel.getByRole('button', { name: 'Bật mic' }).click();
  await page.keyboard.press('Escape');
  expect(await calls(page)).toEqual([['talk'], ['stop'], ['mic', false], ['mic', true], ['back']]);
});

test('on a phone: one column, no microphone or window buttons, and the command box works', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  await expect(card(page, 'Lớp hôm nay')).toContainText('Em chưa có thời khoá biểu', { timeout: T(6000) });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const lefts = await page.locator('main .card').evaluateAll((c) => c.map((x) => Math.round(x.getBoundingClientRect().left)));
  expect(new Set(lefts).size).toBe(1);
  await expect(page.getByRole('button', { name: /Nói|Tắt mic/ })).toHaveCount(0);
  await ask(page, 'mấy giờ rồi');
  await expect(page.locator('.reply')).toContainText('Bây giờ là', { timeout: T(6000) });
});
