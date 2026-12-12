import React from 'react';
import { useNotificationPopup } from '@/services/notifications/reminder-ask';
import { ReminderAskModal } from './reminder-ask-modal';
import { IphoneGuideModal } from './iphone-guide-modal';
import { NotificationsSettingsModal } from './notifications-settings-modal';

/** Renders the notification popups once, in the root layout (same pattern as PlanPopupsHost). */
export function NotificationPopupsHost() {
  const popup = useNotificationPopup();
  return (
    <>
      <ReminderAskModal visible={popup?.kind === 'ask'} />
      <IphoneGuideModal visible={popup?.kind === 'iphone'} />
      <NotificationsSettingsModal visible={popup?.kind === 'settings'} />
    </>
  );
}
