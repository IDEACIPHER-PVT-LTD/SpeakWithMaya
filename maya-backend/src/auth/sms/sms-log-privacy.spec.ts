import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SmsApiLkProvider } from './smsapi-lk.provider.js';
import { IdeamartSmsProvider } from './ideamart-sms.provider.js';
import { maskPhone } from './sms-log.js';

const PHONE = '+94770000123';
const CODE = '482915';

function configWith(values: Record<string, string | undefined>): ConfigService {
  return { get: (key: string) => values[key] } as unknown as ConfigService;
}

describe('maskPhone', () => {
  it('keeps the country code and the last 3 digits only', () => {
    expect(maskPhone('+94770000123')).toBe('94***123');
    expect(maskPhone('0770000123')).toBe('07***123');
    expect(maskPhone('tel:94770000123')).toBe('94***123');
  });

  it('hides very short or empty input completely', () => {
    expect(maskPhone('')).toBe('***');
    expect(maskPhone('1234')).toBe('***');
  });
});

describe('SMS providers never log the login code or the full phone number', () => {
  const logged: string[] = [];

  beforeEach(() => {
    logged.length = 0;
    const capture = (...args: unknown[]) => {
      logged.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
    };
    for (const level of ['log', 'warn', 'error', 'debug', 'verbose'] as const) {
      vi.spyOn(Logger.prototype, level).mockImplementation(capture as any);
    }
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({ status: 'success', statusCode: 'S1000', data: { uid: 'msg-1' } }),
        text: async () => '{"status":"success"}',
      })),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const expectClean = () => {
    expect(logged.length).toBeGreaterThan(0);
    for (const line of logged) {
      expect(line).not.toContain(CODE);
      expect(line).not.toContain('770000123');
    }
  };

  it('SMSAPI.LK', async () => {
    const p = new SmsApiLkProvider(configWith({ SMSAPI_LK_TOKEN: 't', SMSAPI_LK_SENDER_ID: 'MayaAi' }));
    await p.sendOtp(PHONE, CODE);
    expectClean();
  });

  it('SMSAPI.LK with a custom message', async () => {
    const p = new SmsApiLkProvider(configWith({ SMSAPI_LK_TOKEN: 't', SMSAPI_LK_SENDER_ID: 'MayaAi' }));
    await p.sendOtp(PHONE, CODE, 'Your code is {CODE}');
    expectClean();
  });

  it('Ideamart', async () => {
    const p = new IdeamartSmsProvider(configWith({ IDEAMART_APP_ID: 'APP_1', IDEAMART_PASSWORD: 'pw' }));
    await p.sendOtp(PHONE, CODE);
    expectClean();
  });

  it('Ideamart with a custom message', async () => {
    const p = new IdeamartSmsProvider(configWith({ IDEAMART_APP_ID: 'APP_1', IDEAMART_PASSWORD: 'pw' }));
    await p.sendOtp(PHONE, CODE, 'Maya code {OTP}');
    expectClean();
  });
});
