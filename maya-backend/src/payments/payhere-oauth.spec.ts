import { describe, it, expect, vi, afterEach } from 'vitest';
import { ConfigService } from '@nestjs/config';
import { PayHereService } from './payhere.service.js';

function makeService() {
  const config = {
    get: (key: string) =>
      ({
        SUPABASE_URL: 'https://test.supabase.co',
        SUPABASE_SECRET_KEY: 'test-key',
        PAYHERE_MERCHANT_ID: '1211149',
        PAYHERE_MERCHANT_SECRET: 'secret',
        PAYHERE_APP_ID: 'app',
        PAYHERE_APP_SECRET: 'app-secret',
        PAYHERE_MODE: 'sandbox',
      })[key] || '',
  } as unknown as ConfigService;
  return new PayHereService(config) as any;
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('PayHere OAuth token handling', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('waits out a token with only a few seconds left and uses the fresh one', async () => {
    vi.useFakeTimers();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json(200, { access_token: 'old', token_type: 'bearer', expires_in: 2, scope: 'x' }))
      .mockResolvedValueOnce(json(200, { access_token: 'fresh', token_type: 'bearer', expires_in: 600, scope: 'x' }));
    vi.stubGlobal('fetch', fetchMock);
    const service = makeService();
    const tokenPromise = service.getOAuthAccessToken();
    await vi.advanceTimersByTimeAsync(3000);
    expect(await tokenPromise).toBe('fresh');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    // Cached afterwards
    expect(await service.getOAuthAccessToken()).toBe('fresh');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('keeps a healthy token without waiting', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(json(200, { access_token: 'ok', token_type: 'bearer', expires_in: 600, scope: 'x' }));
    vi.stubGlobal('fetch', fetchMock);
    expect(await makeService().getOAuthAccessToken()).toBe('ok');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('order lookup retries once with a new token after 401 invalid_token', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json(200, { access_token: 'stale', token_type: 'bearer', expires_in: 600, scope: 'x' }))
      .mockResolvedValueOnce(json(401, { error: 'invalid_token', error_description: 'Access token expired: stale' }))
      .mockResolvedValueOnce(json(200, { access_token: 'new', token_type: 'bearer', expires_in: 600, scope: 'x' }))
      .mockResolvedValueOnce(json(200, { status: 1, data: [{ order_id: 'O-1', status: 'RECEIVED' }] }));
    vi.stubGlobal('fetch', fetchMock);
    const result = await makeService().queryPaymentByOrderId('O-1');
    expect(result).toEqual({ order_id: 'O-1', status: 'RECEIVED' });
    const searchAuth = fetchMock.mock.calls.filter((c) => String(c[0]).includes('/payment/search')).map((c) => c[1].headers.Authorization);
    expect(searchAuth).toEqual(['Bearer stale', 'Bearer new']);
  });

  it('names a Cloudflare 403 as a firewall block, not bad credentials', async () => {
    const html = '<title>Attention Required! | Cloudflare</title> Cloudflare Ray ID: <strong class="font-semibold">a653274cfe96558c</strong>';
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(html, { status: 403 })));
    const service = makeService();
    const errorSpy = vi.spyOn(service.logger, 'error').mockImplementation(() => undefined);
    await expect(service.getOAuthAccessToken()).rejects.toThrow('PayHere authentication error');
    expect(errorSpy.mock.calls[0][0]).toContain("Blocked by PayHere's Cloudflare firewall (HTTP 403, Ray ID a653274cfe96558c)");
  });
});
