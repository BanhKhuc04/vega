import { expect, test } from '@playwright/test';
import mqtt from 'mqtt';
import type { MqttClient } from 'mqtt';
import { startBroker } from '../../tools/sim/src/broker';
import type { Broker } from '../../tools/sim/src/broker';
import { runSim } from '../../tools/sim/src/simlib';
import type { Sim } from '../../tools/sim/src/simlib';
import { loadConfig } from '../../brain/src/config';
import { startBrain } from '../../brain/src/service';
import type { Brain } from '../../brain/src/service';
import { T, shot, toast, watch } from './helpers';

/** M19 (brief 0026): the Console's plant and door cards against the simulated waterer and lock. */
const TOKEN = 'e2e-console-token-0123456789';
let broker: Broker;
let sim: Sim;
let brain: Brain;
let spy: MqttClient;
let port: number;
const sets: string[] = [];

test.beforeEach(async () => {
  sets.length = 0;
  broker = await startBroker({ port: 0, wsPort: 0 });
  const url = `mqtt://127.0.0.1:${broker.port}`;
  spy = mqtt.connect(url, { reconnectPeriod: 200 });
  await new Promise<void>((r) => spy.once('connect', () => r()));
  spy.on('message', (t, p) => sets.push(`${t} ${p.toString()}`));
  await spy.subscribeAsync(['vega/balcony/plant/set', 'vega/entry/door/set']);
  sim = await runSim({ url, intervalMs: 60_000, piIntervalMs: 60_000, initialCi: 'none', sceneRule: false, esp: true });
  brain = startBrain(loadConfig({ MQTT_URL: url, LLM_ROUTER: 'mock', BRAIN_DB: ':memory:', VOICE_PORT: '0', CONSOLE_TOKEN: TOKEN, FINGER_NAMES: '3:Mẹ' }));
  port = (await brain.voicePort)!;
  await expect.poll(() => brain.registry.get('entry/door')?.locked, { timeout: 5000 }).toBe(true);
});

test.afterEach(async () => {
  await brain.stop().catch(() => {});
  await sim.stop().catch(() => {});
  spy.end(true);
  await broker.close().catch(() => {});
});

test('M19 admin › Cây & cửa: water the plant, a finger in the door history, unlock still waits for confirmation', async ({ page }) => {
  const w = await watch(page);
  await page.route('**/config.js', (r) => r.fulfill({ contentType: 'application/javascript', body: `window.__VEGA__ = { consoleToken: "${TOKEN}" };` }));
  await page.route('**/api/**', async (route) => {
    const u = new URL(route.request().url());
    try {
      await route.fulfill({ response: await route.fetch({ url: `http://127.0.0.1:${port}${u.pathname}${u.search}` }) });
    } catch {
      // the page loads again 1.5 s after a command: that request can land after the test stopped the brain
      await route.abort().catch(() => {});
    }
  });
  sim.finger(3);
  await expect.poll(() => brain.store.deviceEvents('entry/door', 5).length, { timeout: T(3000) }).toBe(1);

  // the menu lists Cây và cửa because this home has them (a home without: desk.spec)
  await page.goto('/admin.html#settings');
  await page.getByRole('navigation', { name: 'Các mục cài đặt' }).getByRole('link', { name: 'Cây và cửa' }).click();
  await expect(page.getByRole('main')).toContainText('mở bởi Mẹ', { timeout: T(4000) });
  const secs = page.getByRole('spinbutton', { name: 'Số giây' });
  await secs.fill('7');
  await secs.press('Enter');
  await page.getByRole('button', { name: 'Tưới' }).click();
  // the button is an ordinary command: the virtual pump gets 7 s
  await expect.poll(() => sets.join('\n'), { timeout: T(3000) }).toContain('vega/balcony/plant/set {"v":1,"water_s":7}');

  await page.getByRole('button', { name: 'Mở khoá' }).click();
  // VEGAS's answer (it waits for Confirm on its screen) shows as a toast
  await expect.poll(() => brain.store.lastCommands(1)[0]?.text, { timeout: T(3000) }).toBe('mở cửa');
  await expect(toast(page, brain.store.lastCommands(1)[0]!.answer)).toBeVisible({ timeout: T(3000) });
  expect(sets.filter((s) => s.startsWith('vega/entry/door/set'))).toEqual([]); // held for the owner's "yes" on the VEGAS screen

  // deleting a finger asks first (brief 0034 B4): "Huỷ" sends nothing
  await page.getByRole('button', { name: 'Xoá', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Huỷ' }).click();
  await expect(page.getByRole('alertdialog')).toBeHidden();
  expect(brain.store.lastCommands(1)[0]?.text).toBe('mở cửa');

  // 0027 R2: the guest button is the same as saying "có khách", and the card shows it is on
  await page.getByRole('button', { name: 'Có khách tới nửa đêm' }).click();
  await expect(page.getByRole('button', { name: 'Khách đã về' })).toBeVisible({ timeout: T(3000) });
  await shot(page, 'admin/home');
  expect(w.errors).toEqual([]);
  expect(w.external).toEqual([]);
});
