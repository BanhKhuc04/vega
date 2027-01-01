import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import mqtt from 'mqtt';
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
async function open(page: Page, hash = '', { api = true, mqtt = true, at = 'desk' } = {}) {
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
  await page.goto(`/${at}.html${mqtt ? `?source=mqtt&mqtt=${encodeURIComponent(`ws://127.0.0.1:${broker.wsPort}`)}` : ''}${hash}`);
  return w;
}
/** The stand-in for pc-agent's shell: records what the page asks for in `window.calls`. */
const shell = (page: Page) =>
  page.addInitScript(() => {
    const calls: unknown[][] = [];
    const call = (n: string) => (...a: unknown[]) => void calls.push([n, ...a]);
    Object.assign(window, { calls });
    window.vegaDesk = { version: 1, talkKey: 'Ctrl+Alt+N', voice: async () => ({ state: 'idle' }), stop: call('stop'), talk: call('talk'), mic: call('mic'), back: call('back'), full: call('full'), notify: call('notify') };
  });
const calls = (page: Page) => page.evaluate(() => (window as unknown as { calls: unknown[][] }).calls);
const voice = (page: Page, detail: object) => page.evaluate((d) => void window.dispatchEvent(new CustomEvent('vega:voice', { detail: d })), detail);
const card = (page: Page, name: string) => page.getByRole('region', { name });
const box = (page: Page) => page.getByRole('combobox', { name: 'Ô lệnh' });
async function ask(page: Page, text: string) {
  await box(page).fill(text);
  await box(page).press('Enter');
}

test('Hôm nay: classes, deadlines and spending come from the brain, whatever markup they hold', async ({ page }) => {
  const day = new Date().getDay();
  const said = async (text: string) => (await (await fetch(`http://127.0.0.1:${port}/api/command`, { method: 'POST', headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' }, body: JSON.stringify({ text }) })).json()) as { answer: string };
  await said(`${day ? `thứ ${day + 1}` : 'chủ nhật'} tiết 1-3 <b>Giải tích</b> phòng D9`);
  await said('ăn trưa 35k');
  const soon = new Date(Date.now() + 3 * 86_400_000);
  await said(`hạn đồ án ${soon.getDate()}/${soon.getMonth() + 1}`);
  await page.setViewportSize({ width: 1264, height: 761 }); // the page inside a 1280x800 window
  const w = await open(page);
  await expect(card(page, 'Cả ngày')).toContainText('<b>Giải tích</b>', { timeout: T(6000) }); // shown as text
  await expect(page.locator('main b', { hasText: /^Giải tích$/ })).toHaveCount(0);
  await expect(card(page, 'Hạn nộp')).toContainText(/3\s*ngày\s*Đồ án/);
  await expect(page.getByRole('main').getByText(/đồ án/i)).toHaveCount(1); // not again as its two reminders
  await expect(page.getByRole('region', { name: /^Chi tiêu tháng/ })).toContainText('35.000 đ');
  await expect(page.getByRole('button', { name: 'Tắt mic' })).toHaveCount(0); // a browser has no shell
  // the day is whole without scrolling; the week stands under it
  expect(await page.getByRole('main').evaluate((m) => m.scrollWidth <= m.clientWidth && m.querySelector('.today')!.getBoundingClientRect().bottom <= m.getBoundingClientRect().bottom)).toBe(true);
  await expect(page.getByRole('region', { name: /^Lịch học tuần/ }).locator('li')).toContainText('<b>Giải tích</b>');
  expect(w.errors).toEqual([]);
  expect(w.external).toEqual([]);
});

test('Hôm nay: a table copied from a school asks when its weeks begin, and replaces a class only after showing it', async ({ page }) => {
  brain.store.addClass({ weekday: 1, start: 420, end: 570, periods: null, subject: 'Lớp cũ', room: null });
  const w = await open(page);
  const day = card(page, 'Cả ngày');
  const opener = day.getByRole('button', { name: 'Dán thời khoá biểu mới' });
  await opener.click();
  await expect(day.getByRole('textbox', { name: /dán vào đây/ })).toBeFocused();
  await day.getByRole('button', { name: 'Thôi' }).click();
  await expect(opener).toBeFocused(); // closed with nothing saved
  await opener.click();
  await day.getByRole('textbox', { name: /dán vào đây/ }).fill('THỨ\tTIẾT\tGIỜ HỌC\tTÊN MÔN HỌC\tPHÒNG\tTUẦN HỌC\n2\t2-4\t7:00 - 9:50\tGiải tích 1\tH1-304\t1-8,10-16\n3\t7-9\t12:00 - 14:50\t<b>Vật lý</b>\tH1-301\t1-16\n--\t--\t--\tQuốc phòng\tBK\t1-3');
  await day.getByRole('button', { name: 'Đọc thử' }).click();
  const said = day.getByRole('status');
  await expect(said).toContainText('Thứ Hai 07:00–09:50 Giải tích 1, phòng H1-304, tuần 1-8 và 10-16', { timeout: T(4000) });
  await expect(said).toContainText('-- · -- · -- · Quốc phòng · BK · 1-3');
  await expect(said).toContainText('1 lớp cũ cùng giờ sẽ bị thay, chỉ khi sếp bấm "Thay và lưu":Thứ Hai 07:00–09:30 Lớp cũ');
  const save = day.getByRole('button', { name: 'Thay và lưu 2 lớp' });
  await expect(save).toBeDisabled();
  const monday = (plus: number) => new Date(new Date(2099, 0, 5 + plus, 12)).toISOString().slice(0, 10);
  const date = day.getByLabel(/Tuần 1 bắt đầu ngày nào/);
  await date.fill('2099-05-01'); // day and month swapped: seen in the words, and put right in the same field
  await expect(day.getByText('Tuần 1 bắt đầu thứ Hai 27/4/2099.')).toBeVisible();
  await expect(save).toBeEnabled({ timeout: T(4000) });
  await date.fill('');
  await expect(save).toBeDisabled();
  await date.fill(monday(2)); // any day of that week
  await expect(day.getByText('Tuần 1 bắt đầu thứ Hai 5/1/2099.')).toBeVisible();
  await expect(said).toContainText('tuần 1-8 và 10-16, từ 5/1 đến 20/4', { timeout: T(4000) });
  await page.screenshot({ path: test.info().outputPath('weeks.png'), fullPage: true });
  expect(brain.store.classes().map((c) => c.subject)).toEqual(['Lớp cũ']);
  await save.click();
  await expect(said).toContainText('Đã lưu 2 lớp', { timeout: T(4000) });
  expect(brain.store.classes().map((c) => [c.subject, c.weeks?.length, c.weeks?.[0]])).toEqual([['Giải tích 1', 15, monday(0)], ['<b>Vật lý</b>', 16, monday(0)]]);
  for (const k of brain.store.classes()) brain.store.deleteClass(k.id);
  expect(w.errors).toEqual([]);
});

test('Hôm nay: a pasted timetable is shown as it was read and saved on the button; pasted into the command box its lines stay apart', async ({ page }) => {
  const w = await open(page);
  const day = card(page, 'Cả ngày');
  const paste = day.getByRole('textbox', { name: /dán vào đây/ });
  await paste.fill('x'.repeat(17_000));
  await day.getByRole('button', { name: 'Đọc thử' }).click();
  await expect(day.getByRole('status')).toContainText('Đoạn này dài quá', { timeout: T(4000) });
  await paste.fill('Thứ 2\ttiết 1-3\tGiải tích\tD9\nThứ 4, 13h-15h, <i>Vật lý</i>\nTuần 1-8');
  await paste.evaluate(() => window.dispatchEvent(new Event('focus'))); // back from the window it was copied in
  await expect(paste).toBeFocused();
  await day.getByRole('button', { name: 'Đọc thử' }).click();
  await expect(day.getByRole('status')).toContainText('Thứ Hai 07:00–09:30 Giải tích, phòng D9', { timeout: T(4000) });
  await expect(day.getByRole('status')).toContainText('<i>Vật lý</i>'); // shown as text
  await expect(day.getByRole('status')).toContainText('1 dòng em không đọc được, sẽ không lưu:Tuần 1-8');
  await page.screenshot({ path: test.info().outputPath('paste.png') });
  expect(brain.store.classes()).toHaveLength(0);
  await day.getByRole('button', { name: 'Lưu 2 lớp' }).click();
  await expect(paste).toHaveCount(0, { timeout: T(4000) });
  expect(brain.store.classes().map((c) => c.subject)).toEqual(['Giải tích', '<i>Vật lý</i>']);
  await box(page).evaluate((el) => {
    const data = new DataTransfer();
    data.setData('text', 'thứ 3 tiết 1 Toán\r\nthứ 5 tiết 2 Hoá\r\n');
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await expect(box(page)).toHaveValue('thứ 3 tiết 1 Toán; thứ 5 tiết 2 Hoá');
  expect(w.errors).toEqual([expect.stringContaining('413')]); // the browser's own line for the text that was too long
});

test('Hôm nay: a class cancelled for today by a sentence is struck through', async ({ page }) => {
  const now = new Date();
  brain.store.addClass({ weekday: now.getDay(), start: 1439, end: 1440, periods: null, subject: 'Giải tích', room: 'D9' }); // 23:59: still ahead
  await open(page);
  const line = card(page, 'Cả ngày').getByRole('listitem').filter({ hasText: 'Giải tích' });
  await expect(line).toContainText('Phòng D9', { timeout: T(4000) });
  await ask(page, 'hôm nay nghỉ Giải tích');
  await expect(line).toContainText('Hôm nay nghỉ', { timeout: T(6000) });
  await expect(line.locator('b')).toHaveCSS('text-decoration-line', 'line-through');
  await expect(page.getByRole('heading', { level: 1 })).not.toContainText('Giải tích');
  await page.screenshot({ path: test.info().outputPath('off.png') });
});

test('Hôm nay: "Xong" and "Bỏ" say the sentence after 5 seconds, "Hoàn tác" takes it back, and leaving neither loses nor doubles it', async ({ page }) => {
  const { store } = brain;
  const today = new Date();
  const soon = `${today.getFullYear() + 1}-01-15`;
  const later = today.setHours(23, 59, 30, 0);
  const own = store.addReminder(Date.now() + 86_400_000, 'Mai là hạn: đồ án', Date.now());
  store.addDeadline('đồ án', soon, [own.id], Date.now());
  store.addDeadline('báo cáo lab', soon, [], Date.now());
  store.addReminder(later, 'gọi mẹ', Date.now());
  store.addReminder(later + 1, 'uống thuốc', Date.now(), true);
  store.addReminder(later + 2, 'đổ rác', Date.now(), false, `w${today.getDay()}`);
  for (const t of ['mua sữa', 'mua sữa chua', '<b>5</b>', 'gọi thợ', 'trả sách', 'giặt áo']) store.addListItem('todo', t, Date.now());
  const todo = () => store.listItems('todo').map((i) => i.text);
  const said: string[] = [];
  page.on('request', (r) => void (r.url().endsWith('/api/command') && said.push((r.postDataJSON() as { text: string }).text)));
  await page.clock.install();
  const w = await open(page);
  const button = (name: string) => page.getByRole('button', { name, exact: true });

  // taken back: nothing is said
  await button('Xong: đồ án').focus();
  await page.keyboard.press('Enter');
  await expect(button('Hoàn tác: đồ án')).toBeFocused();
  await expect(card(page, 'Hạn nộp').locator('s')).toHaveText('Đồ án');
  await page.keyboard.press('Enter');
  await expect(button('Xong: đồ án')).toBeFocused();
  await page.clock.runFor(6000);
  expect(said).toEqual([]);

  // a double click is one press; the deadline goes with its reminder, and the keyboard goes on from there
  await button('Xong: đồ án').dblclick();
  await expect(button('Hoàn tác: đồ án')).toBeVisible();
  await page.clock.runFor(4000);
  expect(said).toEqual([]);
  await page.clock.runFor(1500);
  await expect(button('Hoàn tác: đồ án')).toHaveCount(0, { timeout: T(4000) });
  await expect.poll(() => store.deadlines('2000-01-01', '9999-12-31').map((d) => d.title), { timeout: T(4000) }).toEqual(['báo cáo lab']);
  expect(store.pendingReminders().map((r) => r.text)).toEqual(['gọi mẹ', 'uống thuốc', 'đổ rác']);
  await page.keyboard.press('Tab');
  await expect(button('Xong: báo cáo lab')).toBeFocused();

  // one that comes again, every day or on some days, says so on its button; another screen in between changes nothing
  await expect(card(page, 'Cả ngày')).toContainText('hằng tuần');
  await button('Bỏ hẳn: đổ rác').press('Enter');
  await button('Bỏ hẳn: uống thuốc').click();
  await page.keyboard.press('Control+2');
  await page.clock.runFor(5500);
  await expect.poll(() => store.pendingReminders().map((r) => r.text), { timeout: T(4000) }).toEqual(['gọi mẹ']);
  await page.keyboard.press('Control+1');
  await expect(button('Bỏ: gọi mẹ')).toBeVisible();

  // a to-do goes by its name; one done meanwhile elsewhere is not read as another one
  await expect(button('Xong: giặt áo')).toHaveCount(0);
  await button('Còn 1 việc nữa').click();
  await expect(button('Xong: giặt áo')).toBeVisible();
  await expect(card(page, 'Việc cần làm')).toContainText('<b>5</b>'); // shown as text
  await button('Xong: mua sữa').click();
  store.deleteListItem(store.listItems('todo')[0]!.id);
  await page.clock.runFor(5500);
  await expect(button('Hoàn tác: mua sữa')).toHaveCount(0, { timeout: T(4000) });
  expect(todo()).toContain('mua sữa chua');
  await button('Xong: trả sách').click();
  await page.clock.runFor(5500);
  await expect.poll(todo, { timeout: T(4000) }).toEqual(['mua sữa chua', '<b>5</b>', 'gọi thợ', 'giặt áo']);

  // the page goes away before the 5 seconds are over: said at once, once. Hidden here, not closed: Playwright cannot route what a closed page still sends
  await button('Xong: gọi thợ').press('Enter'); // it stands where the last one was clicked: a click so soon would count as a double one
  await expect(button('Hoàn tác: gọi thợ')).toBeVisible();
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect.poll(todo, { timeout: T(4000) }).toEqual(['mua sữa chua', '<b>5</b>', 'giặt áo']);
  await page.clock.runFor(6000);
  expect([...said].sort()).toEqual(['huỷ nhắc 3', 'huỷ nhắc 4', 'xong hạn 1', 'xong việc gọi thợ', 'xong việc trả sách']);
  expect(w.errors).toEqual([]);
});

test('Hôm nay: what the brain did not do comes back with the reason, and an empty to-do list has no card', async ({ page }) => {
  await open(page);
  await expect(card(page, 'Hạn nộp')).toContainText('Không có hạn nào', { timeout: T(6000) });
  await expect(card(page, 'Việc cần làm')).toHaveCount(0);
  brain.store.addListItem('todo', 'gọi thợ', Date.now());
  await page.reload();
  await page.route('**/api/command', (r) => r.fulfill({ status: 502, body: '' }));
  await page.getByRole('button', { name: 'Xong: gọi thợ' }).click();
  await expect(page.getByRole('main').getByText('Bộ não trên Pi không trả lời')).toBeVisible({ timeout: T(9000) });
  await expect(page.getByRole('button', { name: 'Xong: gọi thợ' })).toBeVisible();
});

test('Hôm nay: "Xong" waits while VEGAS asks for a yes, so it does not cancel that', async ({ page }) => {
  brain.store.addListItem('todo', 'gọi thợ', Date.now());
  const said: string[] = [];
  page.on('request', (r) => void (r.url().endsWith('/api/command') && said.push(r.postData()!)));
  await page.clock.install();
  await open(page);
  await page.getByRole('button', { name: 'Xong: gọi thợ' }).click();
  await ask(page, 'khoá máy tính');
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible({ timeout: T(6000) });
  await page.clock.runFor(8000);
  await expect(dialog).toBeVisible();
  expect(said).toEqual([]);
  await dialog.getByRole('button', { name: 'Huỷ' }).click();
  await page.clock.runFor(1000);
  await expect.poll(() => brain.store.listItems('todo'), { timeout: T(4000) }).toEqual([]);
});

test('no data: every group says "—" and why, and nothing shows a sample value', async ({ page }) => {
  await open(page, '', { api: false, mqtt: false });
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Em chưa xem được lịch hôm nay.', { timeout: T(6000) });
  for (const name of ['Cả ngày', 'Hạn nộp']) await expect(card(page, name), name).toContainText('—');
  await expect(page.getByRole('main')).toContainText('Pi 4 mất liên lạc', { timeout: T(6000) });
  await expect(page.getByRole('region', { name: /^Chi tiêu tháng/ })).toContainText('—');
  await expect(page.getByRole('main')).not.toContainText(/\d+(,\d)? ?(°C|%|ppm|GB)|\d\sđ/);
  await expect(page.getByText('Bộ não trên Pi không trả lời')).toHaveCount(1); // the reason once
  await ask(page, 'mấy giờ rồi');
  await expect(box(page)).toHaveValue('mấy giờ rồi'); // not sent, so it is not lost
  await expect(page.getByText('Mất liên lạc với Pi')).toBeVisible(); // the orb does not look ready
});

const part = (id: string, where: string, over: object = {}) => ({ id, where, up: true, version: null, since: Date.now() - 3 * 86_400_000, seen: Date.now(), problem: null, ...over });
/** The brain's own answer with some parts and health problems changed. */
async function system(page: Page, parts: Record<string, object>, problems: object[] = []) {
  await page.route('**/api/system', async (route) => {
    const s = await (await fetch(`http://127.0.0.1:${port}/api/system`, { headers: { authorization: `Bearer ${TOKEN}` } })).json();
    await route.fulfill({ json: { ...s, parts: s.parts.map((p: { id: string; where: string }) => part(p.id, p.where, parts[p.id])), health: { diskFreePct: 4, backup: null, problems } } });
  });
}

test('Trò chuyện: "Sửa" puts the last spoken sentence in the command box, sends nothing, and leaves typed text alone', async ({ page }) => {
  await open(page, '#tro-chuyen');
  const row = (id: string, ago: number, text: string, answer = 'Xong.') => ({ id, ts: Date.now() - ago, text, answer, ms: 5, llmCalls: 0, origin: 'owner', path: 'x', tools: [] });
  let rows = [row('VOICE-2', 60_000, 'nhắc tôi nộp báo cáo lúc tám giờ'), row('VOICE-1', 120_000, 'bật đèn')];
  await page.route('**/api/commands*', (r) => r.fulfill({ json: rows }));
  await page.reload();
  const fix = page.getByRole('button', { name: 'Sửa câu vừa nói' });
  await expect(fix).toHaveCount(1, { timeout: T(8000) });
  await box(page).fill('đang gõ');
  await expect(fix).toBeDisabled();
  await box(page).fill('');
  await fix.click();
  await expect(box(page)).toHaveValue('nhắc tôi nộp báo cáo lúc tám giờ');
  await expect(box(page)).toBeFocused();
  await page.keyboard.type(' tối'); // the caret is at the end
  await expect(box(page)).toHaveValue('nhắc tôi nộp báo cáo lúc tám giờ tối');
  await page.waitForTimeout(700);
  await expect(page.locator('.me')).toHaveCount(2); // nothing was sent
  rows = [row('VOICE-3', 5_000, '(riêng tư)', '(riêng tư)'), ...rows];
  await page.reload();
  await expect(page.getByText('Một câu riêng tư')).toBeVisible({ timeout: T(8000) });
  await expect(fix).toHaveCount(0);
});

test('Hệ thống: the warning line of every screen opens it; what is broken, unknown and off by the owner are told apart', async ({ page }) => {
  await open(page, '#tro-chuyen');
  await system(
    page,
    {
      ollama: { up: false, problem: 'AI riêng trên máy tính không chạy.' },
      gate: { up: null, since: null, problem: 'Em đang kiểm tra.' },
      ...Object.fromEntries(['mic', 'pc-agent', 'same-version', 'voice', 'vision', 'ui', 'mqtt', 'health'].map((id) => [id, {}])),
      backup: { problem: 'Bản sao lưu chỉ nằm trên Pi, chưa có bản nào ở ngoài.' },
    },
    [{ key: 'disk', title: 'Ổ đĩa Pi sắp đầy', detail: 'x', level: 'medium', since: Date.now() }],
  );
  // ten hours of heat with an hour off in the middle; its memory has one point only, so no line
  const t0 = Date.now() - 10 * 3_600_000;
  const heat = Array.from({ length: 120 }, (_, i) => [t0 + i * 300_000, 48 + (i % 9)]).filter((_, i) => i < 60 || i > 72);
  await page.route('**/api/history*', (r) => r.fulfill({ json: { series: [{ device: 'pi', metric: 'pi_temp', points: heat }, { device: 'pi', metric: 'pi_mem', points: [[t0, 40]] }] } }));
  await page.reload();
  await expect(page.getByText('AI riêng trên máy tính không chạy. Còn 1 việc khác.')).toBeVisible({ timeout: T(8000) });
  await page.getByRole('link', { name: 'Xem Hệ thống' }).last().click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Có 1 phần hỏng hoặc tắt: trả lời bằng AI riêng, còn 1 phần em chưa rõ.');
  await expect(card(page, 'Suy nghĩ').getByRole('listitem').filter({ hasText: 'Gác cửa AI riêng' })).toContainText(/Em đang kiểm tra\..*Chưa rõ/);
  await expect(card(page, 'Giữ an toàn').getByRole('listitem').filter({ hasText: 'Sao lưu' })).toContainText(/chỉ nằm trên Pi.*Nên xem/);
  await expect(card(page, 'Cảnh báo')).toContainText(/Ổ đĩa Pi sắp đầy.*Cần chú ý/);
  const day = page.getByRole('img', { name: 'Nhiệt độ Pi 4 24 giờ qua: thấp 48°, cao 56°, gần nhất 50°' });
  await expect(day.locator('.line')).toHaveCount(2);
  await expect(page.getByRole('img', { name: /^RAM Pi 4 24 giờ/ })).toHaveCount(0);
  await day.press('ArrowLeft');
  await expect(day.locator('.tip')).toContainText('50°');
  await expect(page.getByRole('link', { name: 'Chi tiết kỹ thuật' })).toHaveAttribute('href', '#cai-dat/system');
  // the only button here opens the PC's own AI, by the sentence the owner would say
  await expect(page.getByRole('main').getByRole('button')).toHaveCount(1);
  await card(page, 'Suy nghĩ').getByRole('button', { name: 'Mở lại' }).click();
  await expect(card(page, 'Suy nghĩ').getByRole('button', { name: 'Đang mở' })).toBeDisabled();
  // the brain goes away: nothing of the last answer stays
  await page.unroute('**/api/system');
  await page.route('**/api/system', (r) => r.fulfill({ status: 502 }));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Em chưa hỏi được bộ não');
  await expect(page.getByRole('listitem')).toHaveCount(0);
  await expect(page.getByRole('main')).not.toContainText('chạy tốt');
});

test('three levels of warning: an old problem is a plain line on Hôm nay only, an urgent alert a red one until it is seen', async ({ page }) => {
  await open(page);
  await system(page, Object.fromEntries(['ollama', 'gate', 'mic', 'pc-agent', 'same-version', 'voice', 'vision', 'ui', 'mqtt', 'health', 'backup'].map((id) => [id, {}])), [
    { key: 'watch', title: 'Pi 3 im lặng', detail: 'Kiểm tra nguồn và Wi-Fi của Pi 3.', level: 'normal', since: Date.now() - 11.1 * 86_400_000 },
  ]);
  await page.reload();
  const line = page.locator('.care').filter({ hasText: /Pi 3 im lặng, lần cuối thấy \d+\/\d+\./ });
  await expect(line).toContainText('Thông tin', { timeout: T(8000) });
  await expect(page.getByRole('alert')).toHaveCount(0);
  const pub = mqtt.connect(`mqtt://127.0.0.1:${broker.port}`);
  const alert = (level: string, error: string) => pub.publishAsync('vega/ui/scene', JSON.stringify({ v: 1, ts: new Date().toISOString(), scene: 'alert', ttl: 60, level, data: { title: 'x', error } }));
  await alert('medium', 'Bình nước cạn.');
  await alert('high', 'Có tiếng kính vỡ.');
  await pub.endAsync();
  await expect(page.getByRole('alert')).toHaveText(/^Khẩn Có tiếng kính vỡ\.\s*$/, { timeout: T(4000) });
  await expect(page.getByText('Bình nước cạn.')).toHaveCount(0); // the chat tells what is said; no line of its own
  await page.getByRole('button', { name: 'Đã biết' }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(line).toBeVisible();
  await page.evaluate(() => void (location.hash = 'cai-dat'));
  await expect(page.getByRole('heading', { level: 1, name: 'Cài đặt' })).toBeVisible();
  await expect(line).toHaveCount(0);
});

test("Hệ thống: the PC's AI closed for a game is off, not broken, and no screen warns of it", async ({ page }) => {
  await open(page, '#he-thong');
  await system(page, { ollama: { up: false, off: true, problem: 'x' }, ...Object.fromEntries(['mic', 'pc-agent', 'same-version', 'voice', 'vision', 'ui', 'mqtt', 'health', 'gate', 'backup'].map((id) => [id, {}])) }, []);
  await page.reload();
  await expect(card(page, 'Suy nghĩ').getByRole('listitem').filter({ hasText: 'Trả lời bằng AI riêng' })).toContainText('Đang tắt', { timeout: T(8000) });
  await expect(page.getByRole('heading', { level: 1 })).not.toContainText('hỏng hoặc tắt');
  await expect(page.getByRole('button', { name: 'Mở lại' })).toHaveCount(0);
});

test('Trò chuyện: an answer is drawn in the shape of what it says', async ({ page }) => {
  await open(page, '#tro-chuyen');
  await ask(page, 'thêm sữa, trứng vào danh sách mua');
  await expect(page.locator('.ve')).toHaveCount(1, { timeout: T(6000) });
  await ask(page, 'danh sách mua sắm');
  await expect(page.locator('.sheet').getByRole('listitem')).toHaveText(['Sữa', 'Trứng'], { timeout: T(6000) });
  await expect(page.locator('.sheet h3')).toHaveText('Danh sách mua sắm (2)');
});

test('Hệ thống with the real brain: no PC here, so its parts are not known, and nothing says all is well', async ({ page }) => {
  await open(page, '#he-thong');
  await expect(card(page, 'Suy nghĩ').getByRole('listitem').filter({ hasText: 'Hiểu và làm việc sếp nhờ' })).toContainText('Đang chạy tốt', { timeout: T(8000) });
  await expect(card(page, 'Suy nghĩ').getByRole('listitem').filter({ hasText: 'Trả lời bằng AI riêng' })).toContainText('Chưa rõ');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('em chưa rõ');
});

test('Hôm nay: the countdown ring stays clear of its caption, and nothing moves when the caption comes', async ({ page }) => {
  await page.setViewportSize({ width: 1264, height: 761 });
  await shell(page);
  await open(page);
  const top = async (css: string) => (await page.locator(css).boundingBox())!.y;
  const idle = await top('.today');
  await voice(page, { state: 'ready', until: (await page.evaluate(() => Date.now())) + 20_000 });
  await expect(page.locator('.hero .state')).toContainText('Sẵn sàng');
  expect(await top('.today')).toBe(idle);
  const orb = (await page.locator('.hero .orb').boundingBox())!;
  const ring = orb.y + (orb.height / 2) * (1 + 0.52 * 1.36); // orb.tsx: the arc's radius
  expect(await top('.hero .state')).toBeGreaterThan(ring + 2);
});

/** What the orb's canvas shows as grey levels (0..255) over the page's ground: the mean of each of 40 x 40 cells. Averaged here: how a browser scales a canvas down differs between its renderers. */
const grey = (page: Page) =>
  page.locator('.voice canvas').evaluate((c: HTMLCanvasElement) => {
    const ground = getComputedStyle(document.body).backgroundColor.match(/\d+/g)!.map(Number);
    const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.width).data;
    const sum = new Array<number>(1600).fill(0);
    const count = new Array<number>(1600).fill(0);
    for (let i = 0; i < d.length / 4; i++) {
      const cell = Math.floor((Math.floor(i / c.width) * 40) / c.width) * 40 + Math.floor(((i % c.width) * 40) / c.width);
      const alpha = d[i * 4 + 3]! / 255;
      [0.2126, 0.7152, 0.0722].forEach((k, n) => (sum[cell]! += k * (d[i * 4 + n]! * alpha + ground[n]! * (1 - alpha))));
      count[cell]!++;
    }
    return sum.map((s, i) => s / count[i]!);
  });
const STATES = ['idle', 'ready', 'listening', 'thinking', 'speaking', 'muted', 'off', 'error'];
for (const theme of ['dark', 'light'] as const)
  test(`the orb, ${theme}: without colour and without motion every state still looks different, and nothing covers its middle`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: theme });
    await shell(page);
    await open(page, '#tro-chuyen', { api: false });
    const seen: Record<string, number[]> = {};
    for (const state of STATES) {
      await voice(page, { state, ...(state === 'ready' && { until: (await page.evaluate(() => Date.now())) + 60_000 }) });
      await expect(page.locator('.voice .orb')).toHaveAttribute('data-state', state);
      await page.waitForTimeout(150);
      seen[state] = await grey(page);
    }
    const middle = seen.idle![20 * 40 + 20]!;
    if (theme === 'light') expect(middle).toBeGreaterThan(250); // no dark ball on white
    else expect(middle).toBeLessThan(20);
    for (const a of STATES)
      for (const b of STATES.slice(STATES.indexOf(a) + 1)) {
        const apart = seen[a]!.filter((x, i) => Math.abs(x - seen[b]![i]!) > 12).length; // cells a person can tell apart
        expect(apart, `${a} and ${b}`).toBeGreaterThan(12);
      }
  });

test('the orb: at rest it breathes for a moment and then draws nothing, until something happens', async ({ page }) => {
  await page.clock.install();
  await page.addInitScript(() => {
    const clear = CanvasRenderingContext2D.prototype.clearRect;
    Object.assign(window, { drawn: 0 });
    CanvasRenderingContext2D.prototype.clearRect = function (...a) {
      (window as unknown as { drawn: number }).drawn++;
      return clear.apply(this, a);
    };
  });
  await shell(page);
  await open(page, '#tro-chuyen', { api: false });
  await expect(page.locator('.voice .orb')).toHaveAttribute('data-state', 'idle');
  const drawn = async (ms: number) => {
    const n = () => page.evaluate(() => (window as unknown as { drawn: number }).drawn);
    const before = await n();
    await page.clock.runFor(ms);
    return (await n()) - before;
  };
  expect(await drawn(3000)).toBeGreaterThan(8); // 5 a second without a graphics card, as here
  await drawn(12_000);
  expect(await drawn(5000)).toBe(0);
  await voice(page, { state: 'thinking' });
  expect(await drawn(1000)).toBeGreaterThan(3);
  await voice(page, { state: 'muted' });
  await drawn(1000);
  expect(await drawn(5000)).toBe(0);
});

test('Trò chuyện: an answer without AI claims none, a private turn is one line, and both are there after a reload', async ({ page }) => {
  await open(page, '#tro-chuyen');
  const log = page.getByRole('log');
  await expect(log).toContainText('Chưa có câu nào', { timeout: T(6000) });
  await ask(page, 'mấy giờ rồi');
  await expect(log).toContainText('Bây giờ là', { timeout: T(6000) });
  const logged = (await (await fetch(`http://127.0.0.1:${port}/api/commands`, { headers: { authorization: `Bearer ${TOKEN}` } })).json()) as unknown;
  expect(JSON.stringify(logged)).toContain('"id":"APP-'); // counted apart from the dashboard's own commands (UI-)
  await page.reload();
  await expect(log).toContainText('Bây giờ là', { timeout: T(6000) });
  await expect(log).not.toContainText(/AI|\d ms/);
  await page.route('**/api/commands*', (r) => r.fulfill({ json: [{ id: 'APP-p', ts: Date.now(), text: '(riêng tư)', answer: '(riêng tư)', ms: 5, llmCalls: 0, origin: 'owner' }] }));
  await page.reload();
  await expect(log).toContainText('Một câu riêng tư, em không lưu nội dung', { timeout: T(6000) });
  await expect(log).not.toContainText('(riêng tư)');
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

/** What stands in the app's frame, and where: it must not move when Cài đặt opens. */
const frame = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('.frame > nav a, .frame > nav img, .command, .command input')].map((e) => {
      const r = e.getBoundingClientRect();
      const c = getComputedStyle(e);
      return [r.x, r.y, r.width, r.height, c.fontFamily, c.fontSize, c.borderRadius].join(' ');
    }),
  );

test('Cài đặt is a screen of the app: the frame stays where it is, the look follows Windows, the other screens are as before', async ({ page }) => {
  await shell(page);
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  const w = await open(page, '#he-thong');
  await expect(page.getByRole('listitem').first()).toBeVisible({ timeout: T(6000) });
  const before = await frame(page);
  const heading = () => page.getByRole('heading', { level: 1 }).evaluate((e) => getComputedStyle(e).font);
  const h1 = await heading();
  await page.getByRole('navigation', { name: 'Các màn' }).getByRole('link', { name: 'Cài đặt' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Cài đặt' })).toBeVisible({ timeout: T(6000) });
  await expect(page.getByRole('switch', { name: 'Nghe sếp nói' })).toBeVisible({ timeout: T(6000) });
  expect(await frame(page)).toEqual(before);
  expect(await heading()).toBe(h1);
  // light and dark: a button of the settings has the app's own colours
  const colours = () => page.evaluate(() => ['.settings-part .astryx-button[data-variant="primary"]', '.command .primary'].map((q) => getComputedStyle(document.querySelector(q)!).backgroundColor));
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await expect.poll(async () => new Set(await colours()).size).toBe(1);
  }
  // the first part shows no second to-do list, and its names are the app's
  await expect(page.getByRole('main')).not.toContainText(/Quản trị|Module|brain\.env\.? *Mọi/);
  await page.keyboard.press('Control+1');
  await expect(page.getByRole('heading', { level: 1 })).not.toHaveText('Cài đặt');
  await page.keyboard.press('Control+3');
  expect(await frame(page)).toEqual(before);
  await page.keyboard.press('Control+,');
  await expect(page).toHaveURL(/#cai-dat$/);
  expect([...w.errors, ...w.external]).toEqual([]);
});

test('Cài đặt: the mic is one switch everywhere, a setting changed elsewhere shows, and what is half typed is kept behind the small window', async ({ page }) => {
  await shell(page);
  await open(page, '#cai-dat');
  const mic = page.getByRole('switch', { name: 'Nghe sếp nói' });
  await expect(mic).toBeChecked({ timeout: T(6000) });
  await mic.click();
  expect(await calls(page)).toEqual([['mic', false]]);
  await voice(page, { state: 'muted' }); // the agent says it is off: from here, the tray or the orb alike
  await expect(mic).not.toBeChecked();
  await voice(page, { state: 'idle' });
  await expect(mic).toBeChecked();
  // changed on the phone
  const hints = page.getByRole('switch', { name: 'Gợi ý đúng lúc' });
  const was = await hints.isChecked();
  const put = await fetch(`http://127.0.0.1:${port}/api/settings`, { method: 'PUT', headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' }, body: JSON.stringify({ key: 'HINTS', value: !was }) });
  expect(put.status).toBe(200);
  await expect(hints).toBeChecked({ checked: !was, timeout: T(14_000) });
  const briefing = page.getByRole('textbox', { name: 'Giờ bản tin sáng' });
  await briefing.fill('6:1');
  await page.setViewportSize({ width: 400, height: 640 });
  await expect(page.getByRole('button', { name: 'Mở đầy đủ' })).toBeVisible();
  await expect(briefing).toBeHidden();
  await expect(box(page)).toHaveCount(1);
  await page.setViewportSize({ width: 1264, height: 761 });
  await expect(briefing).toHaveValue('6:1');
});

test('Cài đặt: a question that waits for a yes is asked there too, over what is open; an old link to the admin page lands on its part', async ({ page }) => {
  await shell(page);
  const w = await open(page, '#devices', { at: 'admin' });
  await expect(page).toHaveURL(/desk\.html\?.*#cai-dat\/devices$/);
  await page.getByRole('main').getByRole('button', { name: 'Đèn', exact: true }).click({ timeout: T(8000) });
  await expect(page.getByRole('dialog')).toContainText('livingroom/light', { timeout: T(4000) });
  await fetch(`http://127.0.0.1:${port}/api/command`, { method: 'POST', headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' }, body: JSON.stringify({ text: 'khoá máy tính' }) });
  const ask = page.locator('dialog.confirm');
  await expect(ask).toContainText('Khoá máy tính?', { timeout: T(8000) });
  await expect(ask.getByRole('button', { name: 'Huỷ' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(ask).toHaveCount(0);
  // Ctrl+K finds the parts too
  await page.keyboard.press('Control+k');
  await expect(page.getByRole('listbox')).toHaveCount(0); // not behind the open box
  await page.getByRole('dialog').getByRole('button', { name: 'Đóng' }).click();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await page.keyboard.press('Control+k');
  await box(page).fill('chi phi');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 1, name: 'Chi phí AI' })).toBeVisible({ timeout: T(6000) });
  expect([...w.errors, ...w.external]).toEqual([]);
});

test('the owner\'s voice: a button records it sentence by sentence over any screen, Dừng ends it, and it can be deleted', async ({ page }) => {
  await shell(page);
  await page.addInitScript(() => {
    const { calls } = window as unknown as { calls: unknown[][] };
    Object.assign(window.vegaDesk!, { enrolled: async () => ({ on: false, at: null }), enrol: () => void calls.push(['enrol']), forget: () => void calls.push(['forget']) });
  });
  const step = (detail: object) => page.evaluate((d) => void window.dispatchEvent(new CustomEvent('vega:enrol', { detail: d })), detail);
  await open(page, '#cai-dat');
  const row = page.locator('.setting', { hasText: 'Giọng của sếp' });
  await expect(row).toContainText('Thu rồi thì nói với máy tính này, chỉ giọng của sếp mới ra lệnh được', { timeout: T(6000) });
  await expect(row.getByRole('button', { name: 'Xoá giọng' })).toHaveCount(0);
  await row.getByRole('button', { name: 'Thu giọng' }).click();
  await step({ on: true, say: 'Em đang nghe…', read: '<b>Phòng ngủ</b> bao nhiêu độ', n: 2, of: 8 });
  const box = page.getByRole('dialog', { name: 'Thu giọng của sếp' });
  await expect(box).toContainText('<b>Phòng ngủ</b> bao nhiêu độ'); // as text
  await expect(box).toContainText('Câu 2 trong 8');
  await page.keyboard.press('Escape'); // stops the recording, does not hide the window
  expect((await calls(page)).map((c) => c[0])).toEqual(['enrol', 'stop']);
  await step({ on: false, ok: false, say: '', at: null });
  await expect(box).toHaveCount(0);
  await expect(row.getByRole('button', { name: 'Thu giọng' })).toBeFocused();

  await page.evaluate(() => void (location.hash = 'hom-nay')); // by voice it starts on whatever screen is there
  await step({ on: true, say: 'Hơi nhỏ, sếp đọc lại gần mic hơn nhé.', read: 'Hôm nay trời có mưa không', n: 1, of: 8 });
  await expect(box.getByRole('status')).toHaveText('Hơi nhỏ, sếp đọc lại gần mic hơn nhé.');
  await step({ on: false, ok: false, say: 'Em chưa nhận ra giọng sếp. Sếp thu lại giúp em nhé.', at: null });
  await expect(box.getByRole('button', { name: 'Thu lại' })).toHaveClass('primary'); // the filled button is what to do next
  await expect(box.getByRole('button', { name: 'Đóng' })).not.toHaveClass('primary');
  await box.getByRole('button', { name: 'Thu lại' }).click();
  expect((await calls(page)).at(-1)![0]).toBe('enrol');
  await step({ on: true, say: 'Em đang nghe…', read: 'Hôm nay trời có mưa không', n: 1, of: 8 });
  await step({ on: false, ok: true, say: 'Em nhận ra giọng sếp rồi.', at: '2026-12-25T19:00:00' });
  await box.getByRole('button', { name: 'Xong' }).click();
  await expect(box).toHaveCount(0);

  await page.evaluate(() => void (window.vegaDesk!.enrolled = async () => ({ on: false, at: '2026-12-25T19:00:00' })));
  await page.evaluate(() => void (location.hash = 'cai-dat'));
  await expect(row).toContainText('Đã thu ngày 25/12/2026', { timeout: T(6000) });
  await row.getByRole('button', { name: 'Xoá giọng' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Xoá giọng' }).click();
  await expect.poll(async () => (await calls(page)).at(-1)![0]).toBe('forget');
  await step({ on: false, at: null });
  await expect(row.getByRole('button', { name: 'Thu giọng' })).toBeVisible();
  await voice(page, { state: 'muted' });
  await expect(row).toContainText('Bật mic trước đã sếp nhé.');
  await expect(row.getByRole('button', { name: 'Thu giọng' })).toBeDisabled();
});

test('Cài đặt on a phone: the parts are one list on top, nothing scrolls sideways, the mic is told but not switched', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await open(page, '#cai-dat');
  await expect(page.getByText('Bật tắt trên máy tính.')).toBeVisible({ timeout: T(6000) });
  await expect(page.getByRole('switch', { name: 'Nghe sếp nói' })).toHaveCount(0);
  // no plant waterer and no door lock in this home: their part is not listed
  await expect(page.getByRole('combobox', { name: 'Mục cài đặt' }).getByRole('option', { name: 'Cây và cửa' })).toHaveCount(0);
  for (const part of ['Trí nhớ', 'Lịch học và chi tiêu', 'Giới hạn và khoá', 'Chung']) {
    await page.getByRole('combobox', { name: 'Mục cài đặt' }).selectOption({ label: part });
    await expect(page.getByRole('heading', { level: 1, name: part === 'Chung' ? 'Cài đặt' : part })).toBeVisible();
    await page.waitForTimeout(600);
    expect(await page.evaluate(() => [document.documentElement, document.querySelector('main')!].map((e) => e.scrollWidth - e.clientWidth)), part).toEqual([0, 0]);
  }
});

test('this PC\'s part of VEGAS has no link: said as that in its own window, and not that the PC is off', async ({ page }) => {
  await shell(page);
  await open(page);
  await expect(page.getByText('Phần VEGAS chạy trên máy này chưa nối được Pi 4')).toBeVisible({ timeout: T(9000) });
  await expect(page.getByText('Máy tính chưa nối')).toHaveCount(0);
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
  await voice(page, { state: 'ready', until: (await page.evaluate(() => Date.now())) + 60_000 });
  await expect(panel).toContainText(/Sẵn sàng · (1:00|0:5\d)/); // to the second: the test below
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

test('the small window: Nói stands in the command box and turns into Dừng, the mic in the top line', async ({ page }) => {
  await shell(page);
  await page.setViewportSize({ width: 400, height: 640 });
  await open(page);
  const command = page.locator('.command');
  await command.getByRole('button', { name: 'Nói' }).click();
  await voice(page, { state: 'listening' });
  await command.getByRole('button', { name: 'Dừng' }).click();
  await voice(page, { state: 'muted' });
  await expect(command.getByRole('button', { name: 'Nói' })).toBeDisabled();
  await page.getByRole('banner').getByRole('button', { name: 'Bật mic' }).click();
  expect(await calls(page)).toEqual([['talk'], ['stop'], ['mic', true]]);
});

test('the countdown says exactly the seconds left, whenever it starts between two ticks of the page', async ({ page }) => {
  await page.clock.install();
  await shell(page);
  await open(page, '#tro-chuyen', { api: false });
  const said = page.locator('.voice .state');
  await expect(said).toHaveText('Nghỉ');
  await page.clock.pauseAt(new Date((await page.evaluate(() => Date.now())) + 5000));
  for (const later of [0, 350, 350, 250]) {
    await page.clock.runFor(later);
    await voice(page, { state: 'ready', until: (await page.evaluate(() => Date.now())) + 6000 });
    await expect(said).toHaveText('Sẵn sàng · 0:06');
    await page.clock.runFor(999);
    await expect(said).toHaveText('Sẵn sàng · 0:06');
    await page.clock.runFor(1);
    await expect(said).toHaveText('Sẵn sàng · 0:05');
    await page.clock.runFor(5000);
    await expect(said).toHaveText('Sẵn sàng · 0:00');
    await voice(page, { state: 'idle' });
    await expect(said).toHaveText('Nghỉ');
  }
});

test('on a phone: one column, no microphone or window buttons, and the command box works', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  await expect(card(page, 'Cả ngày')).toContainText('Em chưa có thời khoá biểu', { timeout: T(6000) });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const lefts = await page.locator('main section').evaluateAll((c) => c.map((x) => Math.round(x.getBoundingClientRect().left)));
  expect(new Set(lefts).size).toBe(1);
  await expect(page.getByRole('button', { name: /Nói|Tắt mic/ })).toHaveCount(0);
  await ask(page, 'mấy giờ rồi');
  await expect(page.locator('.reply')).toContainText('Bây giờ là', { timeout: T(6000) });
});

test('Vừa chiếu vừa nói: the picture follows the voice, what comes from the web is text, Esc stops it, and the screen behind is as it was', async ({ page }) => {
  await shell(page);
  const asked: string[] = [];
  page.on('request', (r) => asked.push(r.url()));
  await page.setViewportSize({ width: 1000, height: 660 });
  await open(page);
  await page.route('**/show/*', (r) => r.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="#3b82c4"/></svg>' }));
  await box(page).fill('đang gõ dở');
  const cards = [
    { n: 1, title: '<b>Cầu vồng đôi</b>', url: 'https://www.thien-van.example/a', image: '/show/abc', say: 'Đây là cầu vồng đôi.' },
    { n: 2, title: 'Góc nhìn', url: 'javascript:alert(1)', image: 'https://la.example/x.png', say: 'Cung chính ở góc bốn mươi hai độ.' },
    { n: 4, title: 'Dải Alexander', url: 'https://bau-troi.example/', say: 'Phần trời ở giữa tối hơn.' },
  ];
  const at = (n: number | null) => page.evaluate((d) => void window.dispatchEvent(new CustomEvent('vega:show', { detail: d })), { id: 'A', cards, at: n });
  const show = page.getByRole('region', { name: 'VEGAS đang chiếu' });
  await at(0);
  await expect(show.locator('[data-p="0"]')).toContainText('<b>Cầu vồng đôi</b>');
  await expect(show.locator('[data-p="0"] img')).toBeVisible();
  await expect(show.locator('.words')).toContainText('Đây là cầu vồng đôi.');
  await expect(show.getByRole('link')).toHaveCount(1); // a card that waits is not reached by the keyboard
  await expect(show.getByRole('link')).toHaveAttribute('href', 'https://www.thien-van.example/a');
  await at(1);
  await expect(show.locator('[data-p="0"]')).toContainText('Góc nhìn');
  await expect(show.locator('[data-p="0"] .letter')).toHaveText('G'); // its picture is not the Pi's own
  await expect(show.getByRole('link')).toHaveCount(0);
  await at(3);
  await expect(show.locator('[data-p="all"]')).toHaveCount(3);
  await expect(show.getByRole('link')).toHaveCount(2);
  expect(asked.filter((u) => u.includes('la.example'))).toEqual([]);
  await page.keyboard.press('Escape'); // the voice stops; the window itself is the shell's to put back
  await expect.poll(async () => (await calls(page)).map((c) => c[0])).toEqual(['stop']);
  await at(null);
  await expect(show).toHaveCount(0);
  await expect(box(page)).toHaveValue('đang gõ dở');
});

test('the floating chat: the turn being spoken stands in the corner of the other screens; the edge and its card never cover the thing pointed at', async ({ page }) => {
  await shell(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(page, '#he-thong');
  const long = 'Phần này nghe sếp nói. '.repeat(20);
  await page.route('**/api/commands*', (r) => r.fulfill({ json: [{ id: 'VOICE-9', ts: Date.now(), text: 'cái này là gì', answer: long, ms: 5, llmCalls: 0, origin: 'owner', path: 'x', tools: [] }] }));
  await page.reload();
  const talk = page.getByRole('complementary', { name: 'Đang trò chuyện' });
  const point = (box: number[] | null) => page.evaluate((b) => void window.dispatchEvent(new CustomEvent('vega:point', { detail: b && { box: b } })), box);
  await expect(page.getByRole('button', { name: /cái này là gì/ })).toBeVisible({ timeout: T(8000) }); // the last answer, above the command box
  await expect(talk).toHaveCount(0);
  await voice(page, { state: 'listening' });
  await expect(talk).toContainText('Đang nghe');
  await page.evaluate(() => void (location.hash = 'tro-chuyen')); // that screen shows the turn itself
  await expect(talk).toHaveCount(0);
  await page.evaluate(() => void (location.hash = 'he-thong'));
  await expect(talk).not.toContainText('cái này là gì'); // the turn before this one
  await voice(page, { state: 'speaking' });
  await expect(talk).toContainText('cái này là gì');
  await expect(talk.getByRole('link', { name: 'Đọc cả câu' })).toBeVisible();
  const apart = async () => {
    const [a, b] = [(await talk.boundingBox())!, (await page.locator('.edge').boundingBox())!];
    expect(a.x >= 0 && a.y >= 0 && a.x + a.width <= 1280 && a.y + a.height <= 800).toBe(true);
    return a.x >= b.x + b.width || a.x + a.width <= b.x || a.y >= b.y + b.height || a.y + a.height <= b.y;
  };
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const box of [[120, 200, 300, 60], [900, 500, 340, 80], [110, 90, 1150, 60], [110, 640, 1150, 100]]) {
    await point(box);
    await expect.poll(apart, { message: box.join() }).toBe(true);
  }
  await page.keyboard.press('Escape'); // takes the edge off and stops the voice; the window stays
  await expect(page.locator('.edge')).toHaveCount(0);
  expect((await calls(page)).map((c) => c[0])).toEqual(['stop']);
  await voice(page, { state: 'idle' });
  await expect(talk).toHaveCount(0);
});

test('the cards over the other programs: nothing behind them, no link to the Pi, the mouse only where they stand, and back into the orb', async ({ page }) => {
  await shell(page);
  await page.addInitScript(() => void Object.assign(window.vegaDesk!, { solid: (r: number[][]) => void (window as unknown as { calls: unknown[][] }).calls.push(['solid', r]) }));
  const asked: string[] = [];
  page.on('request', (r) => asked.push(new URL(r.url()).pathname));
  page.on('websocket', (w) => asked.push(w.url()));
  await page.setViewportSize({ width: 1000, height: 660 });
  await page.goto('/desk.html?float');
  const cards = [
    { n: 1, title: '<b>Cầu vồng đôi</b>', url: 'https://www.thien-van.example/a', say: 'Đây là cầu vồng đôi.' },
    { n: 2, title: 'Góc nhìn', url: 'https://vat-ly.example/', say: 'Cung chính ở góc bốn mươi hai độ.' },
  ];
  const at = (n: number | null, orb = { x: 832, y: 492, r: 72 }) => page.evaluate((d) => void window.dispatchEvent(new CustomEvent('vega:show', { detail: d })), { id: 'A', cards, at: n, orb });
  const solid = async () => (await calls(page)).filter((c) => c[0] === 'solid').at(-1)?.[1] as number[][] | undefined;
  const show = page.getByRole('region', { name: 'VEGAS đang chiếu' });
  await at(0);
  await expect(show.locator('[data-p="0"]')).toContainText('<b>Cầu vồng đôi</b>');
  expect(await page.evaluate(() => [document.body, document.querySelector('.show')!].map((e) => getComputedStyle(e).backgroundColor))).toEqual(['rgba(0, 0, 0, 0)', 'rgba(0, 0, 0, 0)']);
  await expect(page.locator('.orb, .frame')).toHaveCount(0); // the real orb is on the screen already
  // what the shell is told is where the cards come to rest
  const boxes = async () => (await Promise.all([show.locator('.words'), show.locator('[data-p="0"] article'), show.locator('[data-p="1"] article')].map((l) => l.boundingBox()))).map((b) => [b!.x, b!.y, b!.width, b!.height].map((v) => Math.round(v / 3)));
  await expect.poll(async () => JSON.stringify(await boxes())).toBe(JSON.stringify((await solid())!.map((r) => r.map((v) => Math.round(v / 3)))));
  const before = (await solid())![0]![0]!;
  await at(0, { x: 168, y: 168, r: 72 }); // dragged to the other corner
  await expect.poll(async () => (await solid())![0]![0]! > before).toBe(true);
  await at(2);
  await expect(show.getByRole('link')).toHaveCount(2);
  await show.getByRole('button', { name: 'Đóng' }).click();
  expect((await calls(page)).filter((c) => c[0] === 'stop')).toHaveLength(1);
  await at(null);
  await expect(show).toHaveCount(0);
  expect(await solid()).toEqual([]);
  expect(asked.filter((u) => u.startsWith('/api') || u.startsWith('ws'))).toEqual([]);
});

test('the light of the cards: it follows the voice, a stop clears the screen at once, and without motion there is none', async ({ page }) => {
  await shell(page);
  await page.goto('/desk.html?float');
  const cards = [1, 2].map((n) => ({ n, title: `Trang ${n}`, url: `https://a.example/${n}`, say: `Câu ${n}.` }));
  const send = (name: string, detail: unknown) => page.evaluate(([n, d]) => void window.dispatchEvent(new CustomEvent(n as string, { detail: d })), [name, detail]);
  const show = page.getByRole('region', { name: 'VEGAS đang chiếu' });
  /** The brightest the light gets in half a second. */
  const light = () =>
    page.evaluate(async () => {
      let most = 0;
      for (const end = performance.now() + 500; performance.now() < end; await new Promise(requestAnimationFrame))
        for (const c of document.querySelectorAll<HTMLElement>('.halo.on canvas')) most = Math.max(most, +getComputedStyle(c).opacity);
      return most;
    });
  await send('vega:show', { id: 'A', cards, at: 0 });
  await expect(show.locator('.halo.on')).toHaveCount(1);
  const quiet = await light();
  await send('vega:level', 1);
  expect(quiet).toBeGreaterThan(0.2);
  expect(await light()).toBeGreaterThan(quiet + 0.2);
  await send('vega:level', 0);
  const took = await page.evaluate(async (d) => {
    const from = performance.now();
    window.dispatchEvent(new CustomEvent('vega:show', { detail: d }));
    while (document.querySelector('.show')) await new Promise((ok) => setTimeout(ok, 5));
    return performance.now() - from;
  }, { id: 'A', cards, at: null });
  expect(took).toBeLessThan(300);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await send('vega:show', { id: 'B', cards, at: 0 });
  await send('vega:level', 1);
  expect(await light()).toBe(0);
  const spot = () => show.locator('[data-p="0"] article').boundingBox();
  const first = await spot();
  await send('vega:show', { id: 'B', cards, at: 1 });
  expect(await spot()).toEqual(first); // the next one is at its place from its first moment
  await expect(show.locator('[data-p="0"]')).toContainText('Trang 2');
});

test('without a graphics card (as here) a panel draws little as it comes: what queues up holds the whole page', async ({ page }) => {
  await shell(page);
  await page.addInitScript(() => {
    const own = CanvasRenderingContext2D.prototype.stroke;
    CanvasRenderingContext2D.prototype.stroke = function (...a: unknown[]) {
      (window as unknown as { strokes: number }).strokes = ((window as unknown as { strokes?: number }).strokes ?? 0) + 1;
      Reflect.apply(own, this, a);
    };
  });
  await page.goto('/desk.html?float');
  const strokes = await page.evaluate(async () => {
    window.dispatchEvent(new CustomEvent('vega:panel', { detail: { id: 'a', orb: { x: 876, y: 536, r: 72 }, panel: { kind: 'gauges', title: 'Máy', items: [{ label: 'Ổ C', value: 94, unit: '%', pct: 94, level: 'bad' }] } } }));
    await new Promise((ok) => setTimeout(ok, 1000));
    return (window as unknown as { strokes: number }).strokes;
  });
  expect(strokes).toBeGreaterThan(0);
  expect(strokes).toBeLessThan(1000); // a slower machine draws fewer; the trail alone was 432 a frame
});

test('the panels over the other programs: they say what came as text, the mouse only where they stand, the buttons, the timers beside them, and nothing left behind', async ({ page }) => {
  await shell(page);
  await page.addInitScript(() => {
    const log = (n: string) => (...a: unknown[]) => void (window as unknown as { calls: unknown[][] }).calls.push([n, ...a]);
    Object.assign(window.vegaDesk!, { solid: log('solid'), panel: log('panel') });
  });
  await page.setViewportSize({ width: 1000, height: 660 });
  await page.goto('/desk.html?float');
  const orb = { x: 876, y: 536, r: 72 };
  const send = (name: string, detail: object) => page.evaluate(([n, d]) => void window.dispatchEvent(new CustomEvent(n as string, { detail: d })), [name, { orb, ...detail }] as const);
  const panel = (id: string, p: object | null) => send('vega:panel', { id, panel: p });
  const timers = (...of: [id: number, text: string, secs: number][]) => send('vega:timers', { items: of.map(([id, text, secs]) => ({ id, text, start: new Date(Date.now() - 60_000).toISOString(), end: new Date(Date.now() + secs * 1000).toISOString() })) });
  const said = async (name: string) => (await calls(page)).filter((c) => c[0] === name).map((c) => c.slice(1));
  const solid = async () => ((await said('solid')).at(-1)?.[0] ?? []) as number[][];
  const deck = page.getByRole('region', { name: 'Bảng của VEGAS' });
  const board = deck.locator('li:not([inert]) > article[data-key]'); // not the one on its way back
  await expect(deck).toHaveCount(0);

  await panel('a', { kind: 'day', title: 'Hôm nay', items: [{ what: 'class', text: '<b>Vật lý</b> <img src=x onerror=alert(1)>', at: '07:30' }, { what: 'task', text: 'Tưới cây' }], weather: { now: -3.4, min: -12, max: 0, code: 73 } });
  await expect(board).toContainText('<b>Vật lý</b> <img src=x onerror=alert(1)>');
  await expect(board).toContainText('−3°');
  await expect(board.locator('img, b b')).toHaveCount(0);
  // where it comes to rest is what the shell is told
  const at = async () => board.boundingBox().then((b) => [b!.x, b!.y, b!.width, b!.height].map((v) => Math.round(v / 3)).join());
  await expect.poll(at).toBe((await solid())[0]!.map((v) => Math.round(v / 3)).join());

  // what is being said is lit, by the panel's own name only
  await send('vega:panel-lit', { id: 'z', lit: [0] });
  await send('vega:panel-lit', { id: 'a', lit: [1, 'rain'] });
  await expect(board.locator('.lit')).toHaveCount(2);
  await expect(board.locator('li.lit')).toContainText('Tưới cây');
  await send('vega:panel-lit', { id: 'a', lit: null });
  await expect(board.locator('.lit')).toHaveCount(0);
  // a click keeps it: the shell is asked, and its answer is what the pin shows
  await expect(board.getByRole('button', { name: 'Giữ bảng' })).toHaveCount(0); // an older shell does not count
  await send('vega:leaving', { ms: 60_000 });
  const pin = board.getByRole('button', { name: 'Giữ bảng' });
  await expect(pin).toHaveAttribute('aria-pressed', 'false');
  await board.getByText('Tưới cây').click();
  await send('vega:leaving', { ms: null, kept: true });
  await expect(pin).toHaveAttribute('aria-pressed', 'true');
  await pin.click();
  await send('vega:leaving', { ms: 60_000, kept: false });
  await expect(pin).toHaveAttribute('aria-pressed', 'false');
  expect(await said('panel')).toEqual([['keep'], ['keep']]);

  // since v38: a fact, the money, rows and a deadline come as text too, and a small cover is not drawn larger than it is
  for (const [p, words] of [
    [{ kind: 'fact', title: '12 nhân 8', value: '96' }, '96'],
    [{ kind: 'spend', title: 'Tháng này', items: [{ text: 'Ăn uống', vnd: 45000 }, { text: '<i>x</i>', vnd: 5000 }] }, '<i>x</i>'],
    [{ kind: 'rows', title: 'Lời nhắc', items: [{ text: 'Gọi mẹ', at: '19:00', note: 'mỗi ngày' }] }, 'Gọi mẹ'],
    [{ kind: 'due', title: 'Hạn', items: [{ text: 'Báo cáo', day: '2020-01-05' }] }, 'Đã qua hạn'],
    [{ kind: 'week', title: 'Tuần này', days: [4, 5, 6, 7, 8, 9].map((d): object => ({ day: `2027-01-0${d}`, items: [{ start: 420, end: 570, text: 'Toán', room: 'D9' }] })).concat({ day: '2027-01-10', items: [] }) }, 'Toán'],
  ] as const) {
    await panel(words, p);
    await expect(board).toContainText(words);
  }
  const art = await page.evaluate(() => Object.assign(document.createElement('canvas'), { width: 96, height: 54 }).toDataURL());
  await panel('song', { kind: 'music', title: 'Một video', artist: '', app: 'Edge', playing: false, pos_s: 0, dur_s: 9, art });
  await expect.poll(async () => (await board.locator('.cover img').boundingBox())?.width).toBe(96);

  // a new panel takes the old one's place; the buttons say what the owner would
  await timers([4, 'Luộc trứng', 600], [5, 'Nghỉ', 4000]);
  await panel('a', null); // as the shell does it: the old one off, the new one on
  await panel('b', { kind: 'remind', id: 1, text: 'Uống thuốc', at: '19:30' });
  await expect(board).toHaveCount(1);
  await expect(deck.locator('[data-swap]')).toHaveCount(1); // out of the old one, not out of the orb
  await expect(deck.getByRole('alert')).toContainText('Uống thuốc');
  await expect.poll(async () => (await solid()).length).toBe(3);
  await expect(deck.locator('.timer time').first()).toHaveText(/^(10:00|9:5\d)$/);
  await expect(deck.locator('.timer time').last()).toHaveText(/^1:06:\d\d$/);
  await deck.getByRole('button', { name: 'Nhắc lại sau 10 phút' }).click();
  await panel('b', null); // the shell's answer: the panel still says that it was heard
  await expect(deck.getByRole('alert')).toContainText(/Em nhắc lại lúc \d\d:\d\d/);
  await expect(board).toHaveCount(0);
  await deck.getByRole('button', { name: 'Tắt hẹn giờ Nghỉ' }).click();
  await panel('c', { kind: 'music', title: 'Bài mẫu', artist: 'Ban nhạc', app: 'Spotify', playing: true, pos_s: 246, dur_s: 247, art: 'https://a.example/track.jpg' });
  await expect(board.locator('img')).toHaveCount(0); // a cover comes inside the message or not at all
  await expect(board.locator('.times')).toHaveText('4:074:07'); // it plays on by itself, and not past the end
  await deck.getByRole('button', { name: 'Tạm dừng' }).click();
  await board.hover();
  await deck.getByRole('button', { name: 'Đóng bảng' }).click();
  expect(await said('panel')).toEqual([['keep'], ['keep'], ['snooze'], ['timer_stop', 5], ['play_pause'], ['close']]);

  // an answer's cards go first; the timers come back after them
  await panel('d', { kind: 'gauges', title: 'Máy', items: [{ label: 'Ổ C', value: 94, unit: '%', pct: 94, level: 'bad' }] });
  await expect(board).toContainText('Quá mức'); // not by colour alone
  const key = await board.getAttribute('data-key');
  await panel('d2', { kind: 'gauges', title: 'Máy', items: [{ label: 'Ổ C', value: 71, unit: '%', pct: 71, level: 'warn' }] });
  await expect(board).toContainText('71%Ổ CNên để ý');
  expect(await board.getAttribute('data-key')).toBe(key); // the same panel, with fresh numbers in it
  const show = { id: 'S', cards: [{ n: 1, title: 'Trang', url: 'https://a.example/', say: 'Câu.' }] };
  await send('vega:show', { ...show, at: 0 });
  await expect(board).toHaveCount(0);
  await expect(deck.locator('.timer')).toHaveCount(0);
  await send('vega:show', { ...show, at: null });
  await expect(deck.locator('.timer')).toHaveCount(2);
  await expect.poll(async () => (await solid()).length).toBe(2);

  // it runs out: it shines, though the brain has taken it off its list
  await timers([4, 'Luộc trứng', 1]);
  await expect(deck.locator('.timer')).toHaveCount(1);
  await page.waitForTimeout(700);
  await timers();
  await expect(deck.locator('.over time')).toHaveText('Hết giờ');
  await expect(deck).toHaveCount(0, { timeout: 9000 });
  expect(await solid()).toEqual([]);
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await panel('e', { kind: 'weather', title: 'Thời tiết', weather: { now: 30, min: 25, max: 33, code: 95 } });
  const first = await at();
  await page.waitForTimeout(400);
  expect(await at()).toBe(first);
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
});
