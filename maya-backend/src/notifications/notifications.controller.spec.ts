import { describe, expect, it, vi } from 'vitest';
import { BadRequestException, UnauthorizedException, ValidationPipe } from '@nestjs/common';
import { NotificationsController, NOTIFICATIONS_VALIDATION } from './notifications.controller.js';
import { AdminTestPushDto, NotificationEventDto, RegisterDeviceDto, RunSchedulerDto, UpdatePreferencesDto } from './dto/notifications.dto.js';
import { AdminGuard } from '../auth/guards/admin.guard.js';

const LOG_ID = '11111111-1111-4111-8111-111111111111';

function setup() {
  const service = {
    registerDevice: vi.fn().mockResolvedValue(undefined),
    unregisterDevice: vi.fn().mockResolvedValue(undefined),
    getPreferences: vi.fn().mockResolvedValue({ reminders: true }),
    updatePreferences: vi.fn().mockResolvedValue({ reminders: false }),
    markEvent: vi.fn().mockResolvedValue(undefined),
    premiumOffer: vi.fn().mockResolvedValue({ show: true, logId: LOG_ID }),
    sendToUser: vi.fn().mockResolvedValue({ logId: LOG_ID, status: 'sent' }),
    setKillSwitch: vi.fn().mockResolvedValue(undefined),
  };
  const auth = { validateAuthToken: vi.fn((h: string) => (h === 'Bearer good' ? 'user-1' : (() => { throw new UnauthorizedException(); })())) };
  const scheduler = { runDue: vi.fn().mockResolvedValue({ due: 0, sent: 0, skipped: 0, duplicate: 0, failed: 0, planned: [] }) };
  const controller = new NotificationsController(service as any, auth as any, scheduler as any);
  return { service, auth, controller, scheduler };
}

const pipe = new ValidationPipe(NOTIFICATIONS_VALIDATION);
const validate = (metatype: any, value: unknown) => pipe.transform(value, { type: 'body', metatype });

describe('NotificationsController auth', () => {
  it('rejects a request with no Authorization header', async () => {
    const { controller } = setup();
    await expect(controller.registerDevice({ token: 't', platform: 'web' } as RegisterDeviceDto, undefined)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('registers the device for the user in the token', async () => {
    const { controller, service } = setup();
    await controller.registerDevice({ token: 'tok', platform: 'android' } as RegisterDeviceDto, 'Bearer good');
    expect(service.registerDevice).toHaveBeenCalledWith('user-1', 'android', 'tok', undefined);
  });

  it('passes the app version along when the app sends one', async () => {
    const { controller, service } = setup();
    await controller.registerDevice({ token: 'tok', platform: 'android', appVersion: '1.0.3' } as RegisterDeviceDto, 'Bearer good');
    expect(service.registerDevice).toHaveBeenCalledWith('user-1', 'android', 'tok', '1.0.3');
  });

  it('passes the change source to preferences, defaulting to settings', async () => {
    const { controller, service } = setup();
    await controller.updatePreferences({ reminders: false } as UpdatePreferencesDto, 'Bearer good');
    expect(service.updatePreferences).toHaveBeenCalledWith('user-1', { reminders: false }, 'settings');
    await controller.updatePreferences({ offers: true, source: 'soft_ask' } as UpdatePreferencesDto, 'Bearer good');
    expect(service.updatePreferences).toHaveBeenLastCalledWith('user-1', { offers: true }, 'soft_ask');
  });

  it('admin endpoints are protected by AdminGuard', () => {
    const proto = NotificationsController.prototype as any;
    for (const name of ['adminTestPush', 'adminKillSwitch', 'adminRunScheduler']) {
      expect(Reflect.getMetadata('__guards__', proto[name])).toContain(AdminGuard);
    }
  });

  it('admin test push is sent as transactional to the chosen learner', async () => {
    const { controller, service } = setup();
    const dto = { userId: LOG_ID, title: 'Test', body: 'Hello', link: '/dashboard' } as AdminTestPushDto;
    const before = Date.now();
    await controller.adminTestPush(dto);
    expect(service.sendToUser).toHaveBeenCalledWith(LOG_ID, {
      type: 'admin_test',
      category: 'transactional',
      cooldownHours: 0,
      message: { title: 'Test', body: 'Hello', link: '/dashboard' },
      expiresAt: expect.any(Date),
    });
    // An admin test is only worth showing for an hour.
    const expiresAt: Date = service.sendToUser.mock.calls[0][1].expiresAt;
    expect(expiresAt.getTime() - before).toBeGreaterThanOrEqual(3_600_000);
    expect(expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(3_600_000);
  });
});

describe('NotificationsController run-scheduler', () => {
  it('run-scheduler is admin-only and dry-runs by default', async () => {
    const { controller, scheduler } = setup();
    expect(Reflect.getMetadata('__guards__', (NotificationsController.prototype as any).adminRunScheduler)).toContain(AdminGuard);
    await controller.adminRunScheduler({} as RunSchedulerDto);
    expect(scheduler.runDue).toHaveBeenLastCalledWith(expect.any(Date), { dryRun: true });
    await controller.adminRunScheduler({ dryRun: false } as RunSchedulerDto);
    expect(scheduler.runDue).toHaveBeenLastCalledWith(expect.any(Date), { dryRun: false });
  });

  it('rejects a non-boolean dryRun', async () => {
    await expect(validate(RunSchedulerDto, { dryRun: 'no' })).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('Notifications DTO validation', () => {
  it('rejects an unknown platform', async () => {
    await expect(validate(RegisterDeviceDto, { token: 't', platform: 'windows' })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects unknown fields', async () => {
    await expect(validate(RegisterDeviceDto, { token: 't', platform: 'web', userId: 'someone' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('accepts a short app version, rejects anything else', async () => {
    await expect(validate(RegisterDeviceDto, { token: 't', platform: 'web', appVersion: '1.0.3' })).resolves.toBeTruthy();
    await expect(validate(RegisterDeviceDto, { token: 't', platform: 'web', appVersion: '2.1.0-beta.1+42' })).resolves.toBeTruthy();
    for (const bad of ['', '1.0 beta', 'x'.repeat(33), '<script>']) {
      await expect(validate(RegisterDeviceDto, { token: 't', platform: 'web', appVersion: bad })).rejects.toBeInstanceOf(BadRequestException);
    }
  });

  it('rejects an empty or huge token', async () => {
    await expect(validate(RegisterDeviceDto, { token: '', platform: 'web' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(validate(RegisterDeviceDto, { token: 'x'.repeat(4097), platform: 'web' })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('accepts a reminder hour of 8–20 (outside quiet hours) or null, nothing else', async () => {
    for (const ok of [8, 19, 20, null]) {
      await expect(validate(UpdatePreferencesDto, { reminderHour: ok })).resolves.toBeTruthy();
    }
    for (const bad of [7, 21, 0, 23, 24]) {
      await expect(validate(UpdatePreferencesDto, { reminderHour: bad })).rejects.toBeInstanceOf(BadRequestException);
    }
  });

  it('accepts reminderHour null ("My usual time") and saves it as null', async () => {
    await expect(validate(UpdatePreferencesDto, { reminderHour: null })).resolves.toBeTruthy();
    const { controller, service } = setup();
    await controller.updatePreferences({ reminderHour: null } as unknown as UpdatePreferencesDto, 'Bearer good');
    expect(service.updatePreferences).toHaveBeenCalledWith('user-1', { reminderHour: null }, 'settings');
  });

  it('controller accepts dismissed events', async () => {
    await expect(validate(NotificationEventDto, { logId: LOG_ID, event: 'dismissed' })).resolves.toBeTruthy();
    const { controller, service } = setup();
    await controller.event({ logId: LOG_ID, event: 'dismissed' } as NotificationEventDto, 'Bearer good');
    expect(service.markEvent).toHaveBeenCalledWith('user-1', LOG_ID, 'dismissed');
  });

  it('premium offer check is for the signed-in learner only', async () => {
    const { controller, service } = setup();
    await expect(controller.premiumOffer(undefined)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(await controller.premiumOffer('Bearer good')).toEqual({ show: true, logId: LOG_ID });
    expect(service.premiumOffer).toHaveBeenCalledWith('user-1');
  });

  it('accepts only opened, clicked or dismissed events with a uuid', async () => {
    await expect(validate(NotificationEventDto, { logId: LOG_ID, event: 'opened' })).resolves.toBeTruthy();
    await expect(validate(NotificationEventDto, { logId: 'x', event: 'opened' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(validate(NotificationEventDto, { logId: LOG_ID, event: 'converted' })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('admin test links may not use a backslash (browsers read /\\host as another site)', async () => {
    const dto = { userId: LOG_ID, title: 'T', body: 'B', link: '/\\evil.com' };
    await expect(validate(AdminTestPushDto, dto)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('admin test links must be app paths, not external URLs', async () => {
    const ok = { userId: LOG_ID, title: 'T', body: 'B', link: '/dashboard' };
    await expect(validate(AdminTestPushDto, ok)).resolves.toBeTruthy();
    await expect(validate(AdminTestPushDto, { ...ok, link: 'https://evil.example' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(validate(AdminTestPushDto, { ...ok, link: '//evil.example' })).rejects.toBeInstanceOf(BadRequestException);
  });
});
