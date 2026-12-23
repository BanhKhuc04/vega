import { describe, expect, it } from 'vitest';
import { SETTING, SETTING_GROUPS } from '../src/admin/labels';

describe('Cài đặt: every named setting has a section', () => {
  it('lists each SETTING key in exactly one group', () => {
    const listed = SETTING_GROUPS.flatMap(([, keys]) => keys);
    expect([...listed].sort()).toEqual(Object.keys(SETTING).sort());
  });
});
