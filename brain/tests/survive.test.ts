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
});
