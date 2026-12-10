// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api } from '../src/admin/api';

const answer = (status: number, body: string) => vi.stubGlobal('fetch', async () => new Response(body, { status, headers: { 'content-type': 'application/json' } }));

describe('admin api(): a refusal says why', () => {
  afterEach(() => vi.unstubAllGlobals());

  it("the brain's reason is part of the message, and the body is kept", async () => {
    answer(400, JSON.stringify({ error: 'label: 1-40 letters, digits, spaces, - or _' }));
    const e = (await api('/api/vision/photo').catch((x: unknown) => x)) as ApiError;
    expect(e).toBeInstanceOf(ApiError);
    expect(e.message).toBe('Bộ não từ chối yêu cầu (HTTP 400): label: 1-40 letters, digits, spaces, - or _.');
    expect([e.status, e.body]).toEqual([400, { error: 'label: 1-40 letters, digits, spaces, - or _' }]);
  });

  it('no reason (not JSON, or no string error): the status alone', async () => {
    answer(404, 'not found');
    expect(((await api('/x').catch((x: unknown) => x)) as ApiError).message).toBe('Bộ não từ chối yêu cầu (HTTP 404).');
    answer(409, JSON.stringify({ error: { line: 3 } }));
    expect(((await api('/x').catch((x: unknown) => x)) as ApiError).message).toBe('Bộ não từ chối yêu cầu (HTTP 409).');
  });
});
