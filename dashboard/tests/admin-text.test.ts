// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { usd } from '../src/admin/api';

describe('admin wording (review 2026-12-24 item 4)', () => {
  it('money: "$0" for nothing, a Vietnamese decimal comma otherwise', () => {
    expect([usd(0), usd(0.0035), usd(0.05), usd(1.2), usd(0.00001)]).toEqual(['$0', '$0,0035', '$0,05', '$1,20', '$0']);
  });
});
