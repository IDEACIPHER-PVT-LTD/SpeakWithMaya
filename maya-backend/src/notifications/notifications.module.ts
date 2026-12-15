import { Logger, Module } from '@nestjs/common';
import { NotificationEngagementController } from './notification-engagement.controller.js';
import { NotificationEngagementService } from './notification-engagement.js';
import { ConfigService } from '@nestjs/config';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { getMessaging } from 'firebase-admin/messaging';
import { AuthModule } from '../auth/auth.module.js';
import { AuthService } from '../auth/auth.service.js';
import { EmailModule } from '../email/email.module.js';
import { NotificationsController } from './notifications.controller.js';
import { NotificationsService } from './notifications.service.js';
import { NotificationScheduler } from './notification-scheduler.js';
import { NOTIFICATION_STORE } from './notification-store.js';
import { SupabaseNotificationStore } from './notification-store.supabase.js';
import { INBOX_STORE } from './inbox-store.js';
import { SupabaseInboxStore } from './inbox-store.supabase.js';
import { InboxService } from './inbox.service.js';
import { NotificationTriggers } from './notification-triggers.js';
import { NotificationsAdminController } from './notifications-admin.controller.js';
import { NotificationTextsService } from './notification-texts.service.js';
import { AdminSendsService } from './admin-sends.service.js';
import { RecurringMessagesService } from './recurring-messages.service.js';
import { NOTIFICATION_ADMIN_STORE } from './notification-admin-store.js';
import { SupabaseNotificationAdminStore } from './notification-admin-store.supabase.js';
import { PUSH_SENDER, type PushSender } from './senders/push-sender.js';
import { FakePushSender } from './senders/fake-push.sender.js';
import { FcmPushSender } from './senders/fcm-push.sender.js';

const DEFAULT_WEB_ORIGIN = 'https://app.speakwithmaya.com';
/** One service-role Supabase client shared by the notification and inbox stores. */
const SUPABASE_CLIENT = Symbol('NOTIFICATIONS_SUPABASE_CLIENT');

function createSupabase(config: ConfigService): SupabaseClient {
  const url = config.get<string>('SUPABASE_URL') || 'https://placeholder.supabase.co';
  const key = config.get<string>('SUPABASE_SECRET_KEY') || config.get<string>('SUPABASE_SERVICE_ROLE_KEY') || 'placeholder-key';
  return createClient(url, key);
}

/** Real Firebase only with NOTIFICATIONS_SENDER=fcm; everything else gets the fake sender. */
export function createPushSender(config: ConfigService): PushSender {
  const logger = new Logger('NotificationsModule');
  if (config.get<string>('NOTIFICATIONS_SENDER') !== 'fcm') {
    logger.log('Push sender: fake (set NOTIFICATIONS_SENDER=fcm to send real pushes)');
    return new FakePushSender();
  }
  const projectId = config.get<string>('FIREBASE_PROJECT_ID');
  const clientEmail = config.get<string>('FIREBASE_CLIENT_EMAIL');
  const privateKey = config.get<string>('FIREBASE_PRIVATE_KEY')?.replace(/\\n/g, '\n');
  if (!projectId || !clientEmail || !privateKey) {
    logger.error('NOTIFICATIONS_SENDER=fcm but FIREBASE_* variables are missing. Using the fake sender.');
    return new FakePushSender();
  }
  const app = getApps()[0] ?? initializeApp({ credential: cert({ projectId, clientEmail, privateKey }) });
  logger.log(`Push sender: Firebase Cloud Messaging (project ${projectId})`);
  return new FcmPushSender(getMessaging(app), config.get<string>('NOTIFICATIONS_WEB_ORIGIN') || DEFAULT_WEB_ORIGIN);
}

@Module({
  imports: [AuthModule, EmailModule],
  controllers: [NotificationsController, NotificationsAdminController, NotificationEngagementController],
  providers: [
    NotificationsService,
    NotificationTriggers,
    NotificationScheduler,
    { provide: PUSH_SENDER, inject: [ConfigService], useFactory: createPushSender },
    { provide: SUPABASE_CLIENT, inject: [ConfigService], useFactory: createSupabase },
    { provide: NOTIFICATION_STORE, inject: [SUPABASE_CLIENT], useFactory: (db: SupabaseClient) => new SupabaseNotificationStore(db) },
    { provide: INBOX_STORE, inject: [SUPABASE_CLIENT], useFactory: (db: SupabaseClient) => new SupabaseInboxStore(db) },
    { provide: NOTIFICATION_ADMIN_STORE, inject: [SUPABASE_CLIENT], useFactory: (db: SupabaseClient) => new SupabaseNotificationAdminStore(db) },
    {
      provide: NotificationEngagementService,
      inject: [SUPABASE_CLIENT, AuthService],
      useFactory: (db: SupabaseClient, auth: AuthService) => new NotificationEngagementService(db, () => auth.getTestAccounts()),
    },
    InboxService,
    NotificationTextsService,
    AdminSendsService,
    RecurringMessagesService,
  ],
  exports: [NotificationsService, InboxService, NotificationTriggers],
})
export class NotificationsModule {}
