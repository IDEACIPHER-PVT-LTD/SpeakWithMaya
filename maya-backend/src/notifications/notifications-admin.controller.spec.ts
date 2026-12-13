import { NotFoundException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { describe, expect, it } from 'vitest';
import { AdminGuard } from '../auth/guards/admin.guard.js';
import { AdminSendsService } from './admin-sends.service.js';
import { MemoryNotificationAdminStore } from './notification-admin-store.memory.js';
import { MemoryNotificationStore } from './notification-store.memory.js';
import { MemoryInboxStore } from './inbox-store.memory.js';
import { InboxService } from './inbox.service.js';
import { NotificationsService } from './notifications.service.js';
import { NotificationTextsService } from './notification-texts.service.js';
import { NotificationsAdminController } from './notifications-admin.controller.js';

const NOW = new Date('2026-12-13T06:30:00Z');

function setup() {
  const admin = new MemoryNotificationAdminStore();
  admin.learners = [{ id: 'u1', plan: 'starter', phone: '+94771234567', signedUpAt: new Date('2026-01-01') }];
  const store = new MemoryNotificationStore();
  const events = { isOnline: () => false, notifyUser: () => {} };
  const notifications = new NotificationsService(store, { send: async () => [] }, new InboxService(new MemoryInboxStore(), events as any, () => NOW), events as any, () => NOW);
  const sends = new AdminSendsService(store, admin, notifications, () => NOW);
  const auth = { normalizePhoneNumber: (p: string) => (p.startsWith('0') ? `+94${p.slice(1)}` : p) };
  const ctrl = new NotificationsAdminController(new NotificationTextsService(admin), sends, notifications, auth as any);
  return { ctrl, admin, store, sends };
}

describe('NotificationsAdminController', () => {
  it('every route is admin only', () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, NotificationsAdminController)).toEqual([AdminGuard]);
  });

  it('finds one learner by a local phone number', async () => {
    const { ctrl } = setup();
    expect(await ctrl.preview({ audience: { kind: 'user', phone: '0771234567' } })).toEqual({ learners: 1 });
  });

  it('says so when no learner has the phone number', async () => {
    const { ctrl } = setup();
    await expect(ctrl.preview({ audience: { kind: 'user', phone: '0770000000' } })).rejects.toBeInstanceOf(NotFoundException);
  });

  it('a plan left out means every plan', async () => {
    const { ctrl } = setup();
    expect(await ctrl.preview({ audience: { kind: 'all' } })).toEqual({ learners: 1 });
  });

  it('sends with the typed text trimmed and no link as null', async () => {
    const { ctrl, admin, sends } = setup();
    const r = await ctrl.send({ si: { title: ' Hi ', body: ' There ' }, kind: 'news', audience: { kind: 'all' } });
    await sends.processQueue();
    expect(r.learners).toBe(1);
    expect(admin.sends[0]).toMatchObject({ si: { title: 'Hi', body: 'There' }, en: null, link: null, audience: { kind: 'all', plan: 'all' } });
  });

  it('a language left blank is not saved', async () => {
    const { ctrl, admin } = setup();
    await ctrl.send({ si: { title: 'Hi', body: 'There' }, en: { title: ' ', body: '' }, kind: 'news', audience: { kind: 'all' } });
    expect(admin.sends[0].en).toBeNull();
  });

  it('overview reports the kill switch', async () => {
    const { ctrl, store } = setup();
    await store.setKillSwitch(true);
    expect(await ctrl.overview()).toEqual({ killSwitch: true, languageMode: 'si' });
  });

  it('sets the message language', async () => {
    const { ctrl, store } = setup();
    expect(await ctrl.setLanguage({ mode: 'country' })).toEqual({ languageMode: 'country' });
    expect(store.languageMode).toBe('country');
  });
});
