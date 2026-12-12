import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SmsApiLkProvider } from './smsapi-lk.provider.js';
import { IdeamartSmsProvider } from './ideamart-sms.provider.js';

function configWith(values: Record<string, string | undefined>): ConfigService {
  return { get: (key: string) => values[key] } as unknown as ConfigService;
}

describe('SMS providers without credentials', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;
  let errorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    errorSpy = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe('SmsApiLkProvider', () => {
    it('does not throw at construction and logs one clear error', () => {
      expect(() => new SmsApiLkProvider(configWith({}))).not.toThrow();
      expect(errorSpy).toHaveBeenCalledTimes(1);
      expect(String(errorSpy.mock.calls[0][0])).toContain('SMSAPI_LK_TOKEN');
    });

    it('sendOtp returns "SMS not configured" without calling the gateway', async () => {
      const provider = new SmsApiLkProvider(configWith({}));
      await expect(provider.sendOtp('0771234567', '123456')).resolves.toEqual({
        success: false,
        error: 'SMS not configured',
      });
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('sendRawMessage returns "SMS not configured" without calling the gateway', async () => {
      const provider = new SmsApiLkProvider(configWith({ SMSAPI_LK_TOKEN: '   ' }));
      await expect(provider.sendRawMessage('0771234567', 'hello')).resolves.toEqual({
        success: false,
        error: 'SMS not configured',
      });
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('does not log the error again on later sends', async () => {
      const provider = new SmsApiLkProvider(configWith({}));
      await provider.sendOtp('0771234567', '123456');
      await provider.sendRawMessage('0771234567', 'hello');
      expect(errorSpy).toHaveBeenCalledTimes(1);
    });

    it('uses the token from config when it is set', async () => {
      fetchSpy.mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ status: 'success', data: { uid: 'm1' } }),
      });
      const provider = new SmsApiLkProvider(
        configWith({ SMSAPI_LK_TOKEN: 'test-token', SMSAPI_LK_SENDER_ID: 'TestSender' }),
      );
      await expect(provider.sendOtp('0771234567', '123456')).resolves.toEqual({
        success: true,
        messageId: 'm1',
      });
      const [, init] = fetchSpy.mock.calls[0];
      expect(init.headers.Authorization).toBe('Bearer test-token');
      expect(JSON.parse(init.body).sender_id).toBe('TestSender');
      expect(errorSpy).not.toHaveBeenCalled();
    });
  });

  describe('IdeamartSmsProvider', () => {
    it('logs one error and sendOtp returns "SMS not configured" without calling the gateway', async () => {
      const provider = new IdeamartSmsProvider(configWith({}));
      expect(errorSpy).toHaveBeenCalledTimes(1);
      expect(String(errorSpy.mock.calls[0][0])).toContain('IDEAMART_APP_ID');
      await expect(provider.sendOtp('0771234567', '123456')).resolves.toEqual({
        success: false,
        error: 'SMS not configured',
      });
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('is not configured when only the app id is set', async () => {
      const provider = new IdeamartSmsProvider(configWith({ IDEAMART_APP_ID: 'APP_TEST' }));
      expect(String(errorSpy.mock.calls[0][0])).toContain('IDEAMART_PASSWORD');
      await expect(provider.sendOtp('0771234567', '123456')).resolves.toMatchObject({
        success: false,
        error: 'SMS not configured',
      });
    });
  });
});
