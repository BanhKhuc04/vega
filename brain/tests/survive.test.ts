import { describe, expect, it } from 'vitest';
import { surviving } from '../src/survive';

describe('surviving (finding 108)', () => {
  it('two places failing on every tick each log once, not in turns; a sync throw and an async rejection are both caught', async () => {
    const logs: string[] = [];
    const survive = surviving((m) => logs.push(m));
    for (let i = 0; i < 3; i++) {
      survive('history', () => {
        throw new Error('database or disk is full');
      });
      survive('reminders', () => Promise.reject(new Error('database or disk is full')));
      await new Promise((r) => setTimeout(r, 0));
    }
    survive('history', () => {
      throw new Error('database disk image is malformed'); // a new reason is news
    });
    survive('ok', () => 1);
    expect(logs).toEqual([
      '[brain] history: database or disk is full (still running)',
      '[brain] reminders: database or disk is full (still running)',
      '[brain] history: database disk image is malformed (still running)',
    ]);
  });

  it('the same failure is logged again after an hour, also across successes in between; never every tick (review of #209)', () => {
    const logs: string[] = [];
    let t = 0;
    const survive = surviving((m) => logs.push(m), () => t);
    // history.tick writes only when a 5-min bucket closes: it succeeds on the ticks between
    for (; t < 2 * 3_600_000; t += 30_000)
      survive('history', () => {
        if (t % 300_000 === 0) throw new Error('database or disk is full');
      });
    expect(logs).toEqual(Array(2).fill('[brain] history: database or disk is full (still running)')); // at 0 and at 1 h
  });
});
