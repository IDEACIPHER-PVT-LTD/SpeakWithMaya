import { describe, expect, it, vi } from 'vitest';
import { BadRequestException, UnauthorizedException, ValidationPipe } from '@nestjs/common';
import { NotificationsController, NOTIFICATIONS_VALIDATION } from './notifications.controller.js';
import { InboxIdParam } from './dto/inbox.dto.js';
import { NotFoundException } from '@nestjs/common';
import { AdminAnnounceDto, AdminMaintenanceNoticeDto, AdminTestPushDto, NotificationEventDto, RegisterDeviceDto, RunSchedulerDto, UpdatePreferencesDto } from './dto/notifications.dto.js';
import { AdminGuard } from '../auth/guards/admin.guard.js';
import { MemoryEmailStore } from '../email/email-store.memory.js';
import { UpdateEmailPreferencesDto } from './dto/notifications.dto.js';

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
    notify: vi.fn().mockResolvedValue({ inboxId: 'i1', push: 'in_app' }),
  };
  const inbox = {
    list: vi.fn().mockResolvedValue({ items: [], unread: 0 }),
    read: vi.fn().mockResolvedValue(undefined),
    readAll: vi.fn().mockResolvedValue(undefined),
    dismiss: vi.fn().mockResolvedValue('ok'),
  };
  const auth = { validateAuthToken: vi.fn((h: string) => (h === 'Bearer good' ? 'user-1' : (() => { throw new UnauthorizedException(); })())) };
  const scheduler = { runDue: vi.fn().mockResolvedValue({ due: 0, sent: 0, skipped: 0, duplicate: 0, failed: 0, planned: [] }) };
  const triggers = { maintenanceNotice: vi.fn().mockResolvedValue(3), announce: vi.fn().mockResolvedValue(5), offerViewed: vi.fn().mockResolvedValue(undefined) };
  const emailStore = new MemoryEmailStore();
  const controller = new NotificationsController(service as any, auth as any, scheduler as any, inbox as any, triggers as any, emailStore);
  return { service, auth, controller, scheduler, inbox, triggers, emailStore };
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
    expect(service.notify.mock.calls[0][0]).toBe(LOG_ID);
    expect(service.notify.mock.calls[0][1].push).toEqual({
      type: 'admin_test',
      category: 'transactional',
      cooldownHours: 0,
      message: { title: 'Test', body: 'Hello', link: '/dashboard' },
      expiresAt: expect.any(Date),
    });
    // An admin test is only worth showing for an hour.
    const expiresAt: Date = service.notify.mock.calls[0][1].push.expiresAt;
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

describe('NotificationsController inbox', () => {
  const ID = '22222222-2222-4222-8222-222222222222';

  it('rejects inbox reads without auth', async () => {
    const { controller } = setup();
    await expect(controller.inbox(undefined)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it("GET returns the service's view for the user in the token", async () => {
    const { controller, inbox } = setup();
    inbox.list.mockResolvedValue({ items: [{ id: ID }], unread: 1 });
    expect(await controller.inbox('Bearer good')).toEqual({ items: [{ id: ID }], unread: 1 });
    expect(inbox.list).toHaveBeenCalledWith('user-1');
  });

  it('read and read-all act for the user in the token', async () => {
    const { controller, inbox } = setup();
    await controller.inboxRead({ id: ID }, 'Bearer good');
    await controller.inboxReadAll('Bearer good');
    expect(inbox.read).toHaveBeenCalledWith('user-1', ID);
    expect(inbox.readAll).toHaveBeenCalledWith('user-1');
  });

  it('dismiss of an urgent item is a 400', async () => {
    const { controller, inbox } = setup();
    inbox.dismiss.mockResolvedValue('urgent');
    await expect(controller.inboxDismiss({ id: ID }, 'Bearer good')).rejects.toThrow(BadRequestException);
    await expect(controller.inboxDismiss({ id: ID }, 'Bearer good')).rejects.toThrow('This message cannot be dismissed');
  });

  it('dismiss of an unknown item is a 404', async () => {
    const { controller, inbox } = setup();
    inbox.dismiss.mockResolvedValue('not_found');
    await expect(controller.inboxDismiss({ id: ID }, 'Bearer good')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('a non-UUID id is refused by the validation pipe', async () => {
    await expect(pipe.transform({ id: 'abc' }, { type: 'param', metatype: InboxIdParam })).rejects.toBeInstanceOf(BadRequestException);
    await expect(pipe.transform({ id: ID }, { type: 'param', metatype: InboxIdParam })).resolves.toMatchObject({ id: ID });
  });

  it('the admin test goes through notify, so it shows in the app or as a push', async () => {
    const { controller, service } = setup();
    await controller.adminTestPush({ userId: 'u9', title: 'T', body: 'B', link: '/dashboard' } as AdminTestPushDto);
    expect(service.notify).toHaveBeenCalledWith('u9', expect.objectContaining({ type: 'admin_test', ctx: { streak: 0, daysAway: 0 } }));
    const input = service.notify.mock.calls[0][1];
    expect(input.push).toMatchObject({ type: 'admin_test', category: 'transactional', message: { title: 'T', body: 'B', link: '/dashboard' } });
    expect(service.sendToUser).not.toHaveBeenCalled();
  });
});

describe('NotificationsController admin messages', () => {
  const notice = { title: 'Update tonight', body: 'Maya is away 1 to 2 AM.', startsAt: '2026-12-14T01:00:00+05:30', endsAt: '2026-12-14T02:00:00+05:30' };

  it('both routes are admin only', () => {
    for (const m of ['adminMaintenanceNotice', 'adminAnnounce'] as const) {
      const guards = Reflect.getMetadata('__guards__', NotificationsController.prototype[m]);
      expect(guards, m).toContain(AdminGuard);
    }
  });

  it('maintenance notice: validated and sent, returns how many learners', async () => {
    const { controller, triggers } = setup();
    const dto = await validate(AdminMaintenanceNoticeDto, notice);
    expect(await controller.adminMaintenanceNotice(dto)).toEqual({ learners: 3 });
    expect(triggers.maintenanceNotice).toHaveBeenCalledWith(notice);
  });

  it('maintenance notice: an end before the start is refused', async () => {
    const { controller } = setup();
    const dto = await validate(AdminMaintenanceNoticeDto, { ...notice, endsAt: '2026-12-14T00:30:00+05:30' });
    await expect(controller.adminMaintenanceNotice(dto)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('maintenance notice: missing times are refused', async () => {
    await expect(validate(AdminMaintenanceNoticeDto, { title: 'x', body: 'y' })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('announce: validated and sent', async () => {
    const { controller, triggers } = setup();
    const dto = await validate(AdminAnnounceDto, { title: 'New conversations', body: 'Two new ones.' });
    expect(await controller.adminAnnounce(dto)).toEqual({ learners: 5 });
    expect(triggers.announce).toHaveBeenCalledWith({ title: 'New conversations', body: 'Two new ones.' });
  });
});

describe('NotificationsController offer viewed', () => {
  it('needs a learner token', async () => {
    const { controller } = setup();
    await expect(controller.offerViewed(undefined)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('records the view for the learner in the token', async () => {
    const { controller, triggers } = setup();
    await controller.offerViewed('Bearer good');
    expect(triggers.offerViewed).toHaveBeenCalledWith('user-1');
  });
});

describe('email preferences', () => {
  it('reads both email kinds as on until the learner unsubscribes', async () => {
    const { controller, emailStore } = setup();
    expect(await controller.getEmailPreferences('Bearer good')).toEqual({ weeklyReport: true, reminders: true, newsAndOffers: true });
    await emailStore.unsubscribe('user-1', 'progress');
    expect(await controller.getEmailPreferences('Bearer good')).toEqual({ weeklyReport: false, reminders: true, newsAndOffers: true });
  });

  it('turns each kind off and back on, and answers with the new state', async () => {
    const { controller, emailStore } = setup();
    expect(await controller.updateEmailPreferences({ reminders: false }, 'Bearer good')).toEqual({ weeklyReport: true, reminders: false, newsAndOffers: true });
    expect(await emailStore.isUnsubscribed('user-1', 'reminders')).toBe(true);
    expect(await controller.updateEmailPreferences({ reminders: true, weeklyReport: false }, 'Bearer good')).toEqual({ weeklyReport: false, reminders: true, newsAndOffers: true });
    expect(await emailStore.isUnsubscribed('user-1', 'reminders')).toBe(false);
  });

  it('turns news and offer emails off and on', async () => {
    const { controller, emailStore } = setup();
    expect(await controller.updateEmailPreferences({ newsAndOffers: false }, 'Bearer good')).toMatchObject({ newsAndOffers: false });
    expect(await emailStore.isUnsubscribed('user-1', 'news')).toBe(true);
    expect(await controller.updateEmailPreferences({ newsAndOffers: true }, 'Bearer good')).toMatchObject({ newsAndOffers: true });
  });

  it('needs a signed-in learner and rejects unknown fields', async () => {
    const { controller } = setup();
    await expect(controller.getEmailPreferences(undefined)).rejects.toBeInstanceOf(UnauthorizedException);
    const pipe = new ValidationPipe(NOTIFICATIONS_VALIDATION);
    await expect(pipe.transform({ offers: true }, { type: 'body', metatype: UpdateEmailPreferencesDto })).rejects.toBeInstanceOf(BadRequestException);
    await expect(pipe.transform({ reminders: 'yes' }, { type: 'body', metatype: UpdateEmailPreferencesDto })).rejects.toBeInstanceOf(BadRequestException);
  });
});
