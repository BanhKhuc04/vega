import { describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import { benchLocal, benchProvider, coversTask, loadCases, localTable, matches, table } from '../bench/bench';
import { MOCK } from '../src/config';

const cases = loadCases(fileURLToPath(new URL('../bench/cases.jsonl', import.meta.url)));

describe('bench', () => {
  it('has 65 Vietnamese sample commands, each with the expected tools', () => {
    expect(cases).toHaveLength(65);
    for (const c of cases) expect(Array.isArray(c.expect)).toBe(true);
    expect(cases.filter((c) => c.expect.length === 0).length).toBeGreaterThanOrEqual(8); // questions that need no tool
  });

  it('matches tools regardless of order; no room means the default room', () => {
    const light = { tool: 'set_device', args: { device: 'livingroom/light', on: true } };
    const temp = { tool: 'get_sensor', args: { metric: 'temp', room: 'bedroom' } };
    expect(matches([light, temp], [{ tool: 'get_sensor', args: { metric: 'temp' } }, light])).toBe(true);
    expect(matches([light], [light, light])).toBe(true);
    expect(matches([light], [{ ...light, args: { ...light.args, on: false } }])).toBe(false);
    expect(matches([], [light])).toBe(false);
    expect(matches([], [])).toBe(true);
  });

  it('M11: with the meaning tier, at least 80% of the commands need no AI and no tool is ever wrong', () => {
    const [exact, meaning] = benchLocal(cases);
    expect(exact!.wrong).toBe(0);
    expect(meaning!.wrong).toBe(0); // the questions that need no tool and "đừng bật đèn" all go to the LLM
    expect(meaning!.correct).toBeGreaterThanOrEqual(Math.ceil(0.8 * meaning!.commands));
    expect(meaning!.correct).toBeGreaterThan(exact!.correct);
    expect(localTable([exact!, meaning!])).toMatch(/^\| tier \| right with no AI \|/);
  });

  it('brief 0047: deadlines, timetable and spending need no AI, and no tool is ever wrong', () => {
    const study = loadCases(fileURLToPath(new URL('../bench/cases-study.jsonl', import.meta.url)));
    const [exact, meaning] = benchLocal(study);
    expect(exact!.wrong).toBe(0);
    expect(meaning!.wrong).toBe(0);
    expect(meaning!.correct).toBe(meaning!.commands);
  });

  it('the ten sentences of the voice yardstick are all done right with no AI', () => {
    const voice = loadCases(fileURLToPath(new URL('../bench/cases-voice.jsonl', import.meta.url)));
    expect(voice).toHaveLength(10);
    const [, meaning] = benchLocal(voice);
    expect(meaning!.misses).toEqual([]);
    expect(meaning!.wrong).toBe(0);
  });

  it('runs the mock provider and prints the table', async () => {
    const row = await benchProvider(MOCK, cases);
    expect(row.total).toBe(65);
    expect(row.errors).toBe(0);
    expect(row.correct).toBeGreaterThanOrEqual(45); // the mock is a fixed baseline: a drop means a regression
    expect(row.usdPer100).toBeGreaterThan(0);
    expect(table([row])).toMatch(/^\| provider \| model \| accuracy \| p50 latency \| USD \/ 100 commands \| errors \|\n\|---/);
  });

  it('M25: a task is done when every step was made over the turns; an extra read is fine, an extra action is not', () => {
    const light = { tool: 'set_device', args: { device: 'livingroom/light', on: false } };
    const door = { tool: 'door_status', args: {} };
    expect(coversTask([light, door], [light, { tool: 'list_devices', args: {} }, door])).toBe(true);
    expect(coversTask([light, door], [light, { tool: 'home_state', args: { hours: 24 } }])).toBe(true); // home_state has the lock
    expect(coversTask([light, door], [light])).toBe(false);
    expect(coversTask([door], [door, { tool: 'set_device', args: { device: 'kitchen/plug', on: false } }])).toBe(false);
    expect(coversTask([{ tool: 'sensor_history', args: { metric: 'temp', day: 'today' } }], [{ tool: 'sensor_history', args: { metric: 'temp', room: 'bedroom', day: 'today', hours: 24 } }])).toBe(true);
  });
});
