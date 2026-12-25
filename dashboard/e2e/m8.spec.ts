import { expect, test } from '@playwright/test';
import type { Browser, BrowserContext, Page } from '@playwright/test';
import mqtt from 'mqtt';
import type { MqttClient } from 'mqtt';
import { SYSTEM_COMMAND, SYSTEM_OPS, SYSTEM_OPS_RESULT, SYSTEM_OPS_STATE, SYSTEM_PRESENCE, deviceTopic, eventTopic } from '@vega/contract';
import { startBroker } from '../../tools/sim/src/broker';
import type { Broker } from '../../tools/sim/src/broker';
import { runSim } from '../../tools/sim/src/simlib';
import type { Sim } from '../../tools/sim/src/simlib';
import { loadConfig } from '../../brain/src/config';
import type { Config } from '../../brain/src/config';
import { startBrain } from '../../brain/src/service';
import type { Brain } from '../../brain/src/service';
import { AWAY_AFTER } from '../../brain/src/presence';
import { T, noHorizontalScroll, shot, toast, watch } from './helpers';

/**
 * M8 end to end (brief 0013, the admin page of brief 0034 since): the admin page against a real brain (its /api forwarded like nginx does, with the token), and
 * the phone (simulated OwnTracks) on the Locate screen and in the AWAY chip.
 */
const TOKEN = 'e2e-console-token-0123456789';
const HOME = { lat: 21.0285, lon: 105.8542 };
// a 1×1 PNG for the OpenStreetMap tiles: CI must not depend on (or load) a third-party tile server
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');

let broker: Broker;
let sim: Sim;
let brain: Brain;
/** The brain's config: the admin page's settings change it in place. */
let cfg: Config;
/** What the brain was started with: a test may start it again with more. */
let env: Record<string, string>;
let spy: MqttClient;
let port: number;
/** The brain's clock runs this far ahead: the AWAY test jumps it past the 10 minutes presence waits (brief 0022). */
let skew = 0;
const last = new Map<string, string>();
const opened: BrowserContext[] = [];

test.beforeEach(async () => {
  last.clear();
  skew = 0;
  broker = await startBroker({ port: 0, wsPort: 0 });
  const url = `mqtt://127.0.0.1:${broker.port}`;
  spy = mqtt.connect(url, { reconnectPeriod: 200 });
  await new Promise<void>((r) => spy.once('connect', () => r()));
  spy.on('message', (t, p) => last.set(t, p.toString()));
  await spy.subscribeAsync('vega/#');
  // the phone walks: 4 fixes at home, then away, one fix every 400 ms
  sim = await runSim({ url, intervalMs: 60_000, piIntervalMs: 60_000, initialCi: 'none', sceneRule: false, phone: HOME, phoneIntervalMs: 400 });
  env = { MQTT_URL: url, LLM_ROUTER: 'mock', BRAIN_DB: ':memory:', VOICE_PORT: '0', CONSOLE_TOKEN: TOKEN, HOME_LAT: String(HOME.lat), HOME_LON: String(HOME.lon) };
  await startTestBrain({});
  await expect.poll(() => brain.registry.switches().length, { timeout: 5000 }).toBe(2);
});

test.afterEach(async () => {
  for (const c of opened.splice(0)) await c.close().catch(() => {});
  await brain.stop().catch(() => {});
  await sim.stop().catch(() => {});
  spy.end(true);
  await broker.close().catch(() => {});
});

/** Starts the brain with `extra` on top of the test's brain.env. */
async function startTestBrain(extra: Record<string, string>): Promise<void> {
  cfg = loadConfig({ ...env, ...extra });
  brain = startBrain(cfg, { now: () => Date.now() + skew });
  port = (await brain.voicePort)!;
}

async function context(browser: Browser, viewport = { width: 1280, height: 800 }): Promise<Page> {
  const ctx = await browser.newContext({ viewport });
  opened.push(ctx);
  return ctx.newPage();
}

/** /api as nginx serves it: forwarded to the brain under test, which checks the token from /config.js. */
async function forwardApi(page: Page): Promise<void> {
  await page.route('**/config.js', (r) => r.fulfill({ contentType: 'application/javascript', body: `window.__VEGA__ = { consoleToken: "${TOKEN}" };` }));
  await page.route('**/api/**', async (route) => {
    const u = new URL(route.request().url());
    try {
      await route.fulfill({ response: await route.fetch({ url: `http://127.0.0.1:${port}${u.pathname}${u.search}` }) });
    } catch (e) {
      // the page navigated (tab switch, goto) while this request was in flight: nobody is waiting for the answer
      if (!/disposed|closed/i.test((e as Error).message)) throw e;
    }
  });
}

const nav = (page: Page, name: string) => page.getByRole('navigation').getByRole('link', { name, exact: true }).click();
const row = (page: Page, text: string) => page.locator('tr', { hasText: text });

async function noSidewaysScroll(page: Page, hash: string): Promise<void> {
  await page.goto(`/admin.html#${hash}`);
  await expect(page.getByRole('main').locator('table, [data-stat], p').first()).toBeVisible({ timeout: T(4000) });
  const [sw, iw] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  expect(sw, `#${hash} scrolls sideways`).toBeLessThanOrEqual(iw);
}

test('0034 Admin: Today, devices (switch one), reminders (cancel one), commands, costs, modules; no sideways scroll at 390 px', async ({ browser }) => {
  const page = await context(browser);
  const w = await watch(page);
  await forwardApi(page);
  const r = brain.store.addReminder(Date.now() + 3_600_000, 'gọi mẹ', Date.now());

  await page.goto('/admin.html');
  await expect(page.locator('[data-stat="Thiết bị"]')).toHaveText('6/6', { timeout: T(4000) });
  await expect(page.locator('[data-stat="Lời nhắc"]')).toHaveText('1');
  await shot(page, 'admin/today');

  await nav(page, 'Thiết bị');
  const light = page.getByRole('switch', { name: 'đèn' });
  await expect(light).not.toBeChecked({ timeout: T(4000) });
  await light.click();
  // the switch sends an ordinary command: the virtual relay switches
  await expect.poll(() => last.get(deviceTopic('livingroom', 'light', 'state')) ?? '', { timeout: T(3000) }).toContain('"on":true');
  await expect(light).toBeChecked();
  await shot(page, 'admin/devices');
  // a row opens the device drawer: every field, controls, the 24 h chart
  await page.getByRole('main').getByRole('button', { name: 'đèn', exact: true }).click();
  const drawer = page.getByRole('dialog');
  await expect(drawer).toContainText('livingroom/light', { timeout: T(3000) });
  await expect(drawer).toContainText('thấp: bật/tắt ngay', { timeout: T(3000) });
  // the whole drawer is on screen, its close button included
  await expect(drawer.getByRole('button', { name: 'Đóng' })).toBeInViewport({ ratio: 1 });
  await page.waitForTimeout(400); // the drawer slides in
  const box = (await drawer.boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(1280 + 1);
  await shot(page, 'admin/device-drawer');
  await drawer.getByRole('button', { name: 'Đóng' }).click();
  await expect(drawer).toBeHidden();

  await nav(page, 'Danh sách & nhắc');
  await row(page, 'gọi mẹ').getByRole('button', { name: 'Huỷ' }).click();
  await expect(toast(page, `Đã huỷ lời nhắc #${r.id}.`)).toBeVisible({ timeout: T(3000) });
  expect(brain.store.pendingReminders()).toEqual([]);

  await nav(page, 'Lệnh');
  await expect(page.locator('tbody tr').first()).toContainText(`huỷ nhắc ${r.id}`, { timeout: T(3000) });
  await page.locator('tbody tr').first().getByRole('button').first().click();
  await expect(page.getByRole('dialog')).toContainText('cục bộ, không AI', { timeout: T(3000) });
  await expect(page.getByRole('dialog')).toContainText('$0 (không gọi AI)', { timeout: T(3000) });
  await shot(page, 'admin/command-drawer');
  await page.getByRole('dialog').getByRole('button', { name: 'Đóng' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  await page.getByRole('searchbox', { name: 'Tìm trong lệnh' }).fill('không có lệnh này');
  await expect(page.getByText('Không có dòng nào khớp.')).toBeVisible();
  await nav(page, 'Chi phí');
  await expect(page.getByRole('main')).toContainText('Không tiêu đồng AI', { timeout: T(3000) });
  // with spending: the chart against the budget, per day, per feature, per provider
  for (let d = 0; d < 5; d++) brain.store.logUsage({ ts: Date.now() - d * 86_400_000, commandId: `u${d}`, task: d % 2 ? 'chat' : 'router', provider: 'mock', model: 'm', tokensIn: 100, tokensOut: 50, usd: 0.01 * (d + 1) });
  await page.reload();
  await expect(page.getByRole('main')).toContainText('Theo nhà cung cấp', { timeout: T(4000) });
  await shot(page, 'admin/costs');
  // Ctrl+K: the command palette jumps to a section
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox', { name: 'Tìm mục hoặc thiết bị' }).fill('Modu');
  await expect(page.getByRole('option', { name: 'Mở Module' })).toBeVisible({ timeout: T(3000) });
  await shot(page, 'admin/palette');
  await page.getByRole('option', { name: 'Mở Module' }).click();
  await expect(page).toHaveURL(/#modules$/, { timeout: T(3000) });
  // what was Quyền truy cập (brief 0035 T2) is the Đang dùng part of Module; an old #access link lands there
  await expect(page.getByRole('main')).toContainText('Vị trí điện thoại', { timeout: T(3000) });
  await page.goto('/admin.html#access');
  await expect(page.getByRole('main')).toContainText('Đang dùng', { timeout: T(3000) });
  await shot(page, 'admin/modules-in-use');

  await page.setViewportSize({ width: 390, height: 800 });
  for (const hash of ['devices', 'commands', 'modules', 'costs', 'today']) await noSidewaysScroll(page, hash);
  await shot(page, 'admin/today-phone');
  expect(w.errors).toEqual([]);
  expect(w.external).toEqual([]);
});

test('0034 Admin › Trí nhớ (M9): items with their level, make one private, forget one; no sideways scroll at 390 px', async ({ browser }) => {
  const page = await context(browser);
  const w = await watch(page);
  await forwardApi(page);
  const now = Date.now();
  const light = brain.store.addMemory({ kind: 'fact', level: 'normal', text: 'tôi thích đèn vàng', name: null, alias: null, pinned: false, created: now, expires: null });
  const mom = brain.store.addMemory({ kind: 'person', level: 'private', text: 'mẹ tôi tên Lan', name: 'Lan', alias: 'Người A', pinned: false, created: now, expires: null });
  brain.store.logMemorySent(now, 'UI-x', 'mock', [light.id]);
  brain.store.addMeant({ ts: now, said: 'mai ngọc gì', key: 'mai ngoc gi', fix: 'mai học gì' }, 'mai hoc gi');

  await page.goto('/admin.html#memory');
  await expect(row(page, 'đèn vàng')).toContainText('thường', { timeout: T(4000) });
  await expect(row(page, 'đèn vàng')).toContainText('1×');
  await expect(row(page, 'tên Lan')).toContainText('riêng tư');
  await expect(row(page, 'tên Lan')).toContainText('chưa bao giờ');

  await row(page, 'đèn vàng').getByRole('button', { name: 'Đổi thành riêng tư' }).click();
  await expect.poll(() => brain.store.memories(Date.now()).find((m) => m.id === light.id)?.level, { timeout: T(3000) }).toBe('private');
  await row(page, 'tên Lan').getByRole('button', { name: 'Quên' }).click();
  await expect.poll(() => brain.store.memories(Date.now()).some((m) => m.id === mom.id), { timeout: T(3000) }).toBe(false);
  await expect(row(page, 'tên Lan')).toHaveCount(0, { timeout: T(3000) });

  // brief 0045 B6: a misheard sentence, what it means, forgotten
  await expect(row(page, 'mai ngọc gì')).toContainText('hiểu là "mai học gì"');
  await row(page, 'mai ngọc gì').getByRole('button', { name: 'Quên' }).click();
  await expect.poll(() => brain.store.examples().length, { timeout: T(3000) }).toBe(0);

  // brief 0035 T5: reworded in its drawer; it was made private above, so it stays private
  await page.getByRole('main').getByRole('button', { name: 'tôi thích đèn vàng' }).click();
  const drawer = page.getByRole('dialog');
  await drawer.getByRole('textbox', { name: 'Sửa nội dung' }).fill('tôi thích đèn trắng');
  await drawer.getByRole('button', { name: 'Lưu' }).click();
  await expect(toast(page, `Đã sửa mục #${light.id} (riêng tư).`)).toBeVisible({ timeout: T(3000) });
  expect(brain.store.memories(Date.now()).find((m) => m.id === light.id)).toMatchObject({ text: 'tôi thích đèn trắng', level: 'private' });
  await drawer.getByRole('button', { name: 'Đóng' }).click();

  await page.setViewportSize({ width: 390, height: 800 });
  await noSidewaysScroll(page, 'memory');
  await expect(row(page, 'đèn trắng')).toBeVisible();
  expect(w.errors).toEqual([]);
  brain.store.clearMemory();
});

test('0034 Admin › Danh sách & nhắc: add an item and cross it off, add a timer; every change is a command', async ({ browser }) => {
  const page = await context(browser);
  const w = await watch(page);
  await forwardApi(page);
  await page.goto('/admin.html#lists');
  await page.getByRole('textbox', { name: 'Thêm vào mua sắm' }).fill('sữa tươi');
  await page.getByRole('textbox', { name: 'Thêm vào mua sắm' }).press('Enter');
  await expect(row(page, 'sữa tươi')).toBeVisible({ timeout: T(3000) });
  expect(brain.store.listItems('shop').map((i) => i.text)).toEqual(['sữa tươi']);
  await page.getByRole('textbox', { name: 'Thêm vào việc cần làm' }).fill('gọi thợ');
  await page.getByRole('button', { name: 'Thêm' }).nth(1).click();
  await expect(row(page, 'gọi thợ')).toBeVisible({ timeout: T(3000) });
  await page.getByRole('button', { name: 'Hẹn giờ', exact: true }).click();
  await page.getByRole('textbox', { name: 'Hẹn giờ: lúc nào, việc gì' }).fill('10 phút luộc trứng');
  await page.getByRole('textbox', { name: 'Hẹn giờ: lúc nào, việc gì' }).press('Enter');
  await expect(row(page, 'luộc trứng')).toBeVisible({ timeout: T(3000) });
  await shot(page, 'admin/lists');
  // a reminder opens its drawer: snooze it 10 minutes
  const egg = brain.store.pendingReminders().find((x) => x.text.includes('luộc trứng'))!;
  await row(page, 'luộc trứng').getByRole('button').first().click();
  await page.getByRole('dialog').getByRole('button', { name: '+ 10 phút' }).click();
  await expect.poll(() => brain.store.pendingReminders().find((x) => x.id === egg.id)?.at, { timeout: T(3000) }).toBe(egg.at + 600_000);
  await shot(page, 'admin/reminder-drawer');
  await page.keyboard.press('Escape');

  // one that repeats on some days says so, in the list and in its drawer, and is not put off as a whole
  brain.store.addReminder(new Date().setHours(48, 0, 0, 0), 'đổ rác', Date.now(), false, 'w1,4');
  await page.reload();
  await expect(page.locator('tr', { hasText: 'đổ rác' })).toContainText('thứ hai và thứ năm hằng tuần', { timeout: T(3000) });
  await page.getByRole('button', { name: 'đổ rác' }).click();
  await expect(page.getByText('thứ hai và thứ năm hằng tuần, cùng giờ')).toBeVisible();
  await expect(page.getByRole('button', { name: '+ 10 phút' })).toHaveCount(0);
  await shot(page, 'admin/reminder-repeats');
  await page.getByRole('dialog').getByRole('button', { name: 'Đóng' }).click();
  await row(page, 'sữa tươi').getByRole('button', { name: 'Đã mua' }).click();
  await expect(row(page, 'sữa tươi')).toHaveCount(0, { timeout: T(3000) });
  expect(brain.store.listItems('shop')).toEqual([]);
  expect(brain.store.lastCommands(5).map((c) => c.text)).toContain('thêm sữa tươi vào danh sách mua sắm');
  await page.setViewportSize({ width: 390, height: 800 });
  await noSidewaysScroll(page, 'lists');
  expect(w.errors).toEqual([]);
});

test('0034 Admin › Cảnh & luật: a scene with an error is not saved; a good one is saved and runs at once, no restart; back to the repo file', async ({ browser }) => {
  const page = await context(browser);
  const w = await watch(page);
  await forwardApi(page);
  await page.goto('/admin.html#config');
  const yaml = page.getByRole('textbox', { name: 'scenes.yaml' });
  await expect(page.getByText('Đang dùng file của repo', { exact: false })).toBeVisible({ timeout: T(4000) });
  const save = page.getByRole('button', { name: 'Lưu', exact: true });

  await yaml.fill('- name: xem phim\n  then:\n    - { device: livingroom/light, on: maybe }\n');
  await page.getByRole('button', { name: 'Kiểm tra' }).click();
  await expect(page.getByText(/^Dòng 1: scene 1 "xem phim"/)).toBeVisible({ timeout: T(3000) });
  await expect(save).toBeDisabled();
  // brief 0035 T3: the error jumps to its line; the changed lines are listed before any save
  await page.getByRole('button', { name: 'Tới dòng 1' }).click();
  await expect(yaml).toBeFocused();
  await expect(page.getByText('con trỏ ở dòng 1', { exact: false })).toBeVisible();
  await expect(page.getByRole('heading', { name: /^Thay đổi so với bản đang dùng/ })).toBeVisible();
  await expect(page.getByLabel('Các dòng thay đổi')).toContainText('+   3      - { device: livingroom/light, on: maybe }');

  await yaml.fill('- name: xem phim\n  say: [movie night]\n  then:\n    - { device: livingroom/light, on: true }\n    - { device: garage/heater, on: true }\n');
  await page.getByRole('button', { name: 'Kiểm tra' }).click();
  await expect(row(page, 'xem phim')).toContainText('garage/heater: bật', { timeout: T(3000) });
  await expect(row(page, 'xem phim')).toContainText('chưa có thiết bị');
  await shot(page, 'admin/config');
  await save.click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Lưu' }).click();
  await expect(toast(page, 'Đã lưu scenes.yaml. VEGAS dùng bản mới ngay.')).toBeVisible({ timeout: T(3000) });
  await expect(page.getByText('Đang dùng bản sửa trên trang', { exact: false })).toBeVisible({ timeout: T(3000) });

  // the brain was not restarted: the new scene runs now and switches the relay
  await row(page, 'xem phim').getByRole('button', { name: 'Chạy thử' }).click();
  await expect.poll(() => last.get(deviceTopic('livingroom', 'light', 'state')) ?? '', { timeout: T(3000) }).toContain('"on":true');
  await expect(row(page, 'đang dùng')).toHaveCount(1);

  await page.getByRole('button', { name: 'Về bản gốc của repo' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Khôi phục' }).click();
  await expect(page.getByText('Đang dùng file của repo', { exact: false })).toBeVisible({ timeout: T(3000) });
  await expect(row(page, 'về file của repo')).toBeVisible();
  await page.setViewportSize({ width: 390, height: 800 });
  await noSidewaysScroll(page, 'config');
  await shot(page, 'admin/config-phone');
  expect(w.errors).toEqual([]);
});

test('0034 T5 Admin › Cài đặt: the budget applies at once, secrets only set or not; Nhật ký shows old → new', async ({ browser }) => {
  const page = await context(browser);
  const w = await watch(page);
  await forwardApi(page);
  await page.goto('/admin.html#settings');
  const budget = page.locator('[data-setting="BUDGET_USD_DAY"]');
  const amount = page.getByRole('spinbutton', { name: 'Ngân sách AI mỗi ngày' });
  await expect(amount).toHaveValue(/^0[.,]5$/, { timeout: T(4000) });
  await expect(row(page, 'CONSOLE_TOKEN')).toContainText('đã đặt');
  await expect(row(page, 'TAVILY_API_KEY')).toContainText('chưa đặt');
  // Vietnamese numbers: a comma before the decimals
  // the field moves the caret to the end when it gets focus: select all after that
  await amount.click();
  await amount.press('Control+a');
  await amount.pressSequentially('1,25');
  await amount.press('Enter');
  await budget.getByRole('button', { name: 'Lưu' }).click();
  await expect(toast(page, 'Ngân sách AI mỗi ngày: đã lưu, áp dụng ngay.')).toBeVisible({ timeout: T(3000) });
  expect(cfg.budgetUsdDay).toBe(1.25);
  await expect(budget).toContainText('Về brain.env');
  // the usage chip of the VEGAS screen follows: the brain republishes the budget
  await expect.poll(() => last.get(eventTopic('llm_usage')) ?? '', { timeout: T(3000) }).toContain('"budget_usd":1.25');
  // a clock time: "6:45" is padded to 06:45
  const briefing = page.locator('[data-setting="BRIEFING_AT"]');
  await briefing.getByRole('textbox').fill('6:45');
  await briefing.getByRole('button', { name: 'Lưu' }).click();
  await expect.poll(() => cfg.briefingAt, { timeout: T(3000) }).toBe('06:45');
  await page.getByRole('switch', { name: 'Tâm trạng mô phỏng' }).click();
  await expect.poll(() => cfg.mood, { timeout: T(3000) }).toBe(false);
  // a setting the brain reads only at start: the page says so and offers the restart (brief 0035 T2)
  const lang = page.locator('[data-setting="VEGA_LANG"]');
  await lang.getByRole('button', { name: 'English' }).click();
  await lang.getByRole('button', { name: 'Lưu' }).click();
  await expect(page.getByText('Cần khởi động lại vega-brain: Ngôn ngữ VEGAS tự nói')).toBeVisible({ timeout: T(3000) });
  await lang.getByRole('button', { name: 'Về brain.env' }).click();
  await expect(page.getByText('Cần khởi động lại vega-brain', { exact: false })).toBeHidden({ timeout: T(3000) });
  await page.evaluate(() => window.scrollTo(0, 0));
  await shot(page, 'admin/settings');

  await nav(page, 'Nhật ký');
  await expect(row(page, 'Ngân sách AI mỗi ngày')).toContainText('0.5 → 1.25', { timeout: T(3000) });
  await expect(row(page, 'Tâm trạng mô phỏng')).toContainText('bật → tắt');
  await shot(page, 'admin/audit');

  await nav(page, 'Cài đặt');
  await budget.getByRole('button', { name: 'Về brain.env' }).click();
  await expect.poll(() => cfg.budgetUsdDay, { timeout: T(3000) }).toBe(0.5);
  await page.setViewportSize({ width: 390, height: 800 });
  await noSidewaysScroll(page, 'audit');
  await noSidewaysScroll(page, 'settings');
  await shot(page, 'admin/settings-phone');
  expect(w.errors).toEqual([]);
});

test('0034 T6 Admin › Hệ thống: restart is locked without ops.sh; with it, asks first, sends the order, shows the answer, logs it', async ({ browser }) => {
  const page = await context(browser);
  const w = await watch(page);
  await forwardApi(page);
  await page.goto('/admin.html#system');
  await expect(page.getByText('Chưa có trợ giúp ops.sh', { exact: false })).toBeVisible({ timeout: T(4000) });
  await expect(row(page, 'vega-vision').getByRole('button', { name: 'Khởi động lại' })).toBeDisabled();
  await expect(row(page, 'ban công')).toContainText('ESP8266');

  // ops.sh, played here: says it runs, and answers each order
  const orders: string[] = [];
  spy.on('message', (t, m) => {
    if (t !== SYSTEM_OPS) return;
    orders.push(m.toString());
    const id = (JSON.parse(m.toString()) as { id: string }).id;
    spy.publish(SYSTEM_OPS_RESULT, JSON.stringify({ v: 1, ts: new Date().toISOString(), id, ok: true }));
  });
  await spy.publishAsync(SYSTEM_OPS_STATE, '{"v":1,"online":true}', { retain: true });
  await page.reload();
  const button = row(page, 'vega-vision').getByRole('button', { name: 'Khởi động lại' });
  await expect(button).toBeEnabled({ timeout: T(4000) });
  await button.click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText('Camera và nhận đồ vật tạm dừng');
  await page.waitForTimeout(400); // the dialog fades in: the screenshot only
  await shot(page, 'admin/system-confirm');
  await dialog.getByRole('button', { name: 'Khởi động lại' }).click();
  await expect(toast(page, 'vega-vision đã khởi động lại.')).toBeVisible({ timeout: T(4000) });
  expect(orders.map((o) => (JSON.parse(o) as { service: string }).service)).toEqual(['vega-vision']);
  await shot(page, 'admin/system');

  await nav(page, 'Nhật ký');
  await expect(page.locator('tbody tr').first()).toContainText('vega-vision', { timeout: T(3000) });
  await page.setViewportSize({ width: 390, height: 800 });
  await noSidewaysScroll(page, 'system');
  await shot(page, 'admin/system-phone');
  await spy.publishAsync(SYSTEM_OPS_STATE, '', { retain: true });
  expect(w.errors).toEqual([]);
});

test('0034 T7 Admin › Module: web search off at once (VEGAS says so), on again; a setting waits for a restart; logged', async ({ browser }) => {
  await brain.stop();
  await startTestBrain({ TAVILY_API_KEY: 'tvly-e2e-not-a-real-key' });
  const page = await context(browser);
  const w = await watch(page);
  await forwardApi(page);
  await page.goto('/admin.html#modules');
  const search = page.locator('[data-module="search"]');
  await expect(search).toContainText('bật', { timeout: T(4000) });
  await expect(page.getByText('TAVILY_API_KEY: đã đặt')).toBeVisible();
  await expect(page.locator('[data-module="telegram"]')).toContainText('thiếu cấu hình');
  await page.getByRole('switch', { name: 'Bật Tìm web' }).click();
  await expect(toast(page, 'Tìm web: đã tắt.')).toBeVisible({ timeout: T(3000) });
  expect(cfg.search).toBeNull();
  // what VEGAS answers now, with no call to Tavily
  const ask = async (text: string) => (await (await fetch(`http://127.0.0.1:${port}/api/command`, { method: 'POST', headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' }, body: JSON.stringify({ text }) })).json()) as { answer: string };
  expect((await ask('tìm kiếm cảm biến CO2')).answer).toContain('Tìm web đang tắt');
  await page.getByRole('switch', { name: 'Bật Tìm web' }).click();
  await expect(toast(page, 'Tìm web: đã bật.')).toBeVisible({ timeout: T(3000) });
  expect(cfg.search).not.toBeNull();

  // a non-secret setting: saved now, used from the next start
  const lat = page.locator('[data-config="WEATHER_LAT"]');
  await lat.getByRole('textbox').fill('21.03');
  await lat.getByRole('button', { name: 'Lưu' }).click();
  await expect(toast(page, 'WEATHER_LAT: đã lưu, áp dụng khi khởi động lại vega-brain.')).toBeVisible({ timeout: T(3000) });
  await expect(page.getByText('Cần khởi động lại vega-brain: Thời tiết')).toBeVisible();
  expect(cfg.weather).toBeNull();
  await page.evaluate(() => window.scrollTo(0, 0));
  await shot(page, 'admin/modules');

  await nav(page, 'Nhật ký');
  await expect(row(page, 'Tìm web').first()).toContainText('tắt → bật', { timeout: T(3000) });
  await expect(row(page, 'WEATHER_LAT')).toContainText('— → 21.03');
  await page.setViewportSize({ width: 390, height: 800 });
  await noSidewaysScroll(page, 'modules');
  await page.reload(); // without the toasts
  await expect(search).toContainText('bật', { timeout: T(4000) });
  await shot(page, 'admin/modules-phone');
  expect(w.errors).toEqual([]);
});

test('0034 Admin: a wrong token shows how to fix it; the side menu becomes a drawer on a phone', async ({ browser }) => {
  const page = await context(browser, { width: 390, height: 800 });
  await page.route('**/config.js', (r) => r.fulfill({ contentType: 'application/javascript', body: 'window.__VEGA__ = { consoleToken: "wrong-token-wrong-token-00" };' }));
  await page.route('**/api/**', async (route) => route.fulfill({ response: await route.fetch({ url: `http://127.0.0.1:${port}${new URL(route.request().url()).pathname}` }) }));
  await page.goto('/admin.html');
  await expect(page.getByText('Token quản trị sai', { exact: false })).toBeVisible({ timeout: T(4000) });
  await expect(page.getByRole('navigation').getByRole('link', { name: 'Thiết bị', exact: true })).toBeHidden();
});

test('0034 Admin on a phone (460 px): the menu closes after a pick, table headers never break mid-word, names are whole, the drawer fits', async ({ browser }) => {
  const page = await context(browser, { width: 460, height: 900 });
  const w = await watch(page);
  await forwardApi(page);
  // 24 hours of readings for the balcony sensor, so its drawer has charts (the last route added wins)
  const hours = Array.from({ length: 25 }, (_, i) => Date.now() - (24 - i) * 3_600_000);
  const series = (metric: string, y: (i: number) => number) => ({ device: 'balcony/env', metric, points: hours.map((t, i) => [t, y(i)]) });
  await page.route('**/api/history**', (r) => r.fulfill({ json: { series: [series('temp', (i) => 24 + Math.sin(i / 4) * 3), series('humidity', (i) => 55 + i), series('co2', (i) => 420 + i * 40)] } }));
  await page.goto('/admin.html#today');
  await page.getByRole('button', { name: 'Open navigation' }).click();
  await page.getByRole('link', { name: 'Thiết bị', exact: true }).click();
  await expect(page).toHaveURL(/#devices$/);
  await expect(page.getByRole('dialog')).toBeHidden({ timeout: T(2000) });
  const table = page.getByRole('region', { name: 'Thiết bị' }).locator('table');
  await expect(table.locator('tbody tr').first()).toBeVisible({ timeout: T(4000) });
  // every header on one line, every device name shown whole
  const broken = await table.evaluate((t) => {
    // a second line starts at least half a line lower (a sort icon is only a pixel or two off the text)
    const lines = (el: Element) => {
      const r = document.createRange();
      r.selectNodeContents(el);
      const tops = [...r.getClientRects()].filter((x) => x.width > 1 && x.height > 1).map((x) => x.top);
      return tops.length && Math.max(...tops) - Math.min(...tops) > 8 ? 2 : 1;
    };
    const cut = (el: HTMLElement) => [el, ...el.querySelectorAll<HTMLElement>('*')].some((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflow !== 'visible');
    return [...[...t.querySelectorAll('th')].filter((th) => lines(th) > 1).map((th) => `header ${th.textContent}`), ...[...t.querySelectorAll<HTMLElement>('tbody td:first-child')].filter(cut).map((td) => `name ${td.textContent}`)];
  });
  await shot(page, 'admin/devices-phone');
  expect(broken).toEqual([]);
  const [sw, iw] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  expect(sw).toBeLessThanOrEqual(iw);

  // a sensor: its id, a risk badge, a chart
  await table.getByRole('button', { name: 'ban công' }).click();
  const drawer = page.getByRole('dialog');
  await expect(drawer.locator('figure')).toHaveCount(3, { timeout: T(3000) });
  await page.waitForTimeout(400); // the drawer slides in
  const box = (await drawer.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(460 + 1);
  const wide = await drawer.evaluate((d) => [...d.querySelectorAll<HTMLElement>('*')].filter((e) => e.getBoundingClientRect().right > window.innerWidth + 1).map((e) => `${e.tagName} ${(e.textContent ?? '').slice(0, 30)}`));
  expect(wide).toEqual([]);
  await shot(page, 'admin/device-drawer-phone');
  expect(w.errors).toEqual([]);
});

test('M8 Locate: "tôi đang ở đâu" shows the phone on an OpenStreetMap map; walking away turns on AWAY', async ({ browser }) => {
  const page = await context(browser, { width: 1440, height: 900 });
  const w = await watch(page);
  const tiles: string[] = [];
  await page.route('https://tile.openstreetmap.org/**', (r) => {
    tiles.push(r.request().url());
    return r.fulfill({ contentType: 'image/png', body: PNG });
  });
  await page.goto(`/?quality=css&source=mqtt&mqtt=${encodeURIComponent(`ws://127.0.0.1:${broker.wsPort}`)}`);
  await expect(page.locator('#connTxt')).toHaveText('Trực tuyến', { timeout: 6000 });

  await expect.poll(() => brain.locator.latest !== null, { timeout: T(3000) }).toBe(true);
  const before = last.get(SYSTEM_COMMAND);
  await page.locator('#q').fill('tôi đang ở đâu');
  await page.locator('#q').press('Enter');
  await expect.poll(() => last.get(SYSTEM_COMMAND) !== before, { timeout: T(2000) }).toBe(true);
  await expect(page.locator('[data-tpl=locate] #map .osm')).toBeVisible({ timeout: T(4000) });
  await expect(page.locator('[data-tpl=locate] #map a', { hasText: 'Open in Maps' })).toHaveAttribute('rel', 'noopener noreferrer');
  await expect(page.locator('[data-p=nmea]')).toBeHidden();
  expect(tiles.length).toBeGreaterThanOrEqual(15);

  // the walk leaves the home circle after four fixes. Presence also listens to the bedroom radar, which sees someone there
  // in the daytime: empty the room. Then the phone must say "away" for 10 minutes: each poll jumps the brain's clock 10 min.
  await sim.killDevice('bedroom/radar');
  await expect.poll(() => brain.registry.get('bedroom/radar')?.online, { timeout: T(3000) }).toBe(false);
  await expect.poll(() => brain.locator.atHome, { timeout: T(5000) }).toBe(false);
  await expect
    .poll(() => {
      skew += AWAY_AFTER;
      brain.presence.check();
      return last.get(SYSTEM_PRESENCE) ?? '';
    }, { timeout: T(3000) })
    .toContain('"away"');
  await expect(page.locator('#awayChip')).toBeVisible();
  await noHorizontalScroll(page);
  expect(w.errors).toEqual([]);
  expect(w.external).toEqual([]);
});
