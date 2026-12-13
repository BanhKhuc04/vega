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

  it('a place that works again is forgotten: full, ok, full logs two lines, sync and async alike', async () => {
    const logs: string[] = [];
    const survive = surviving((m) => logs.push(m));
    const full = () => {
      throw new Error('database or disk is full');
    };
    for (const f of [full, full, () => 1, full]) survive('history', f);
    for (const f of [() => Promise.reject(new Error('database or disk is full')), () => Promise.resolve(), () => Promise.reject(new Error('database or disk is full'))]) {
      survive('reminders', f);
      await new Promise((r) => setTimeout(r, 0));
    }
    expect(logs).toEqual([
      '[brain] history: database or disk is full (still running)',
      '[brain] history: database or disk is full (still running)',
      '[brain] reminders: database or disk is full (still running)',
      '[brain] reminders: database or disk is full (still running)',
    ]);
  });
});
