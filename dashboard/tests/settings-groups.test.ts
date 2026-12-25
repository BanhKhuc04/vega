import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SETTING, SETTING_GROUPS, TECH_GROUPS } from '../src/admin/labels';
import { SECTIONS, href, sectionOf } from '../src/admin/sections';

describe('Cài đặt', () => {
  it('lists each SETTING key in exactly one group', () => {
    const listed = [...SETTING_GROUPS, ...TECH_GROUPS].flatMap(([, keys]) => keys);
    expect([...listed].sort()).toEqual(Object.keys(SETTING).sort());
  });
  it('an address opens its part; an old or unknown one still opens something', () => {
    for (const s of SECTIONS) expect(sectionOf(href(s))).toBe(s);
    expect(sectionOf('#cai-dat/access').id).toBe('modules');
    for (const old of ['#cai-dat', '#cai-dat/settings', '#cai-dat/today', '#cai-dat/x']) expect(sectionOf(old).id).toBe('settings');
  });
  it('has no colour of its own: only the shared tokens', () => {
    const css = readFileSync(resolve(import.meta.dirname, '../src/admin/admin.css'), 'utf8');
    expect(css.match(/#[0-9a-f]{3,8}\b|\b(rgba?|hsla?|oklch|light-dark)\(/gi)).toBeNull();
  });
});
