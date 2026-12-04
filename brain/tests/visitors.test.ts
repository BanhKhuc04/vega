import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config';
import { Visitors, parseGuestCommand } from '../src/visitors';
import { makeAgent } from './harness';

describe('guests today (M21)', () => {
  it('the door alarm only logs until DOOR_ALARM=on (0026 risk 2: a week of log first)', () => {
    expect(loadConfig({}).doorAlarm).toBe('log');
    expect(loadConfig({ DOOR_ALARM: 'on' }).doorAlarm).toBe('on');
  });

  it('"có khách" until midnight, "hết khách" off; other sentences are not this', () => {
    expect(parseGuestCommand('Có khách')).toBe(true);
    expect(parseGuestCommand('vega ơi hết khách')).toBe(false);
    expect(parseGuestCommand('có khách đến chơi không')).toBeNull();
    const v = new Visitors();
    const t = new Date(2026, 11, 5, 15, 0).getTime();
    v.command(true, 'vi', t);
    expect(v.active(t)).toBe(true);
    expect(v.active(new Date(2026, 11, 5, 23, 59).getTime())).toBe(true);
    expect(v.active(new Date(2026, 11, 6, 0, 0).getTime())).toBe(false);
    v.command(false, 'vi', t);
    expect(v.active(t)).toBe(false);
  });

  it('the owner says it: answered locally, no AI', async () => {
    const visitors = new Visitors();
    const t = makeAgent({ deps: { visitors } });
    const out = await t.agent.handle({ id: 'UI-1', text: 'có khách', origin: 'owner' });
    expect(out).toMatchObject({ path: 'local', llmCalls: 0, answer: expect.stringContaining('Chế độ có khách') });
    expect(visitors.active(Date.now())).toBe(true);
  });
});
