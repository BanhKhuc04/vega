// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { problemText, usd } from '../src/admin/api';
import type { Overview } from '../src/admin/api';
import { presence } from '../src/admin/sections/Today';

const NOW = Date.UTC(2026, 11, 24, 8);
const health = (o: Partial<NonNullable<Overview['health']>> = {}): NonNullable<Overview['health']> => ({ services: null, reportedAt: null, backup: null, diskFreePct: null, problems: [], ...o });

describe('admin wording (review 2026-12-24 item 4)', () => {
  it('money: "$0" for nothing, a Vietnamese decimal comma otherwise', () => {
    expect([usd(0), usd(0.0035), usd(0.05), usd(1.2), usd(0.00001)]).toEqual(['$0', '$0,0035', '$0,05', '$1,20', '$0']);
  });

  it('health problems in Vietnamese, with the figures from the snapshot; an unknown one stays as the brain sent it', () => {
    const h = health({ watchAt: NOW - 10 * 86_400_000 });
    expect(problemText({ key: 'watch', title: 'Pi 3 watchdog silent', detail: 'No heartbeat from the Pi 3 for 10 d' }, h, NOW)).toBe(
      'Pi 3 im lặng · Không nhận tín hiệu từ Pi 3 từ 10 ngày trước: nếu Pi này sập sẽ không có gì báo về điện thoại.',
    );
    expect(problemText({ key: 'svc-vega-brain', title: 'vega-brain down', detail: '' }, h, NOW)).toMatch(/^vega-brain ngừng chạy · /);
    const failed = health({ backup: { ts: '', ok: false, offsite: false, error: 'disk full' } });
    expect(problemText({ key: 'backup', title: 'backup failed', detail: '' }, failed, NOW)).toBe('Backup lỗi · Lần backup cuối bị lỗi: disk full.');
    expect(problemText({ key: 'new-thing', title: 'new thing', detail: 'details' }, h, NOW)).toBe('new thing · details');
  });

  it('a location older than a day is "không rõ", with its age', () => {
    const at = (ago: number, home: boolean | null = true) => presence({ now: NOW, presence: { home, device: 'phone', updated: NOW - ago } });
    expect(at(60_000)).toBe('ở nhà');
    expect(at(60_000, false)).toBe('đi vắng');
    expect(at(30 * 86_400_000)).toBe('không rõ (30 ngày trước)');
    expect(presence({ now: NOW, presence: null })).toBe('—');
  });
});
