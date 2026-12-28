import React, { useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { fontStyle } from '@/theme/fonts';
import { InboxStore, useInbox } from '@/services/notifications/inbox-store';
import { unreadCount, type InboxItem } from '@/services/notifications/inbox-model';
import { runInboxAction } from './run-action';
import { NotificationsSheet } from './notifications-sheet';
import { NotificationsPanel } from './notifications-panel';

/** The bell in the top bar: unread badge, and the notifications sheet (phone) or panel (desktop). */
export function NotificationBell({ variant }: { variant: 'phone' | 'desktop' }) {
  const { items } = useInbox();
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState({ top: 72, right: 32 });
  const ref = useRef<View>(null);
  const { width } = useWindowDimensions();
  const count = unreadCount(items, new Date());
  const desktop = variant === 'desktop';
  const size = desktop ? 40 : 36;

  const toggle = () => {
    if (open) return setOpen(false);
    if (desktop && ref.current) {
      ref.current.measureInWindow((x, y, w, h) => {
        setAnchor({ top: y + h + 10, right: Math.max(12, width - (x + w)) });
        setOpen(true);
      });
      return;
    }
    setOpen(true);
  };

  const onPress = (item: InboxItem) => {
    // Anything that opens something else closes the list first; a message with no action only reads.
    if (item.action) setOpen(false);
    runInboxAction(item);
  };

  const label = count > 0 ? `Notifications, ${count} unread` : 'Notifications';
  return (
    <>
      <Pressable
        ref={ref}
        onPress={toggle}
        accessibilityRole="button"
        accessibilityLabel={label}
        hitSlop={6}
        style={[styles.bell, { width: size, height: size, borderRadius: size / 2, backgroundColor: desktop ? '#E6EDFF' : '#F1F5F9' }]}
      >
        <Ionicons name="notifications-outline" size={desktop ? 20 : 19} color="#0f172a" />
        {count > 0 && (
          <View style={styles.badge}>
            <Text style={styles.badgeText}>{count > 9 ? '9+' : String(count)}</Text>
          </View>
        )}
      </Pressable>
      {desktop ? (
        <NotificationsPanel
          visible={open}
          items={items}
          anchor={anchor}
          onClose={() => setOpen(false)}
          onReadAll={() => void InboxStore.readAll()}
          onPress={onPress}
        />
      ) : (
        <NotificationsSheet
          visible={open}
          items={items}
          onClose={() => setOpen(false)}
          onReadAll={() => void InboxStore.readAll()}
          onPress={onPress}
        />
      )}
    </>
  );
}

const styles = StyleSheet.create({
  bell: { alignItems: 'center', justifyContent: 'center' },
  badge: {
    position: 'absolute',
    top: -3,
    right: -4,
    minWidth: 18,
    height: 18,
    paddingHorizontal: 4,
    borderRadius: 9,
    backgroundColor: '#EF4444',
    borderWidth: 2,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { ...fontStyle('inter', 'bold'), fontSize: 10, lineHeight: 12, color: '#FFFFFF' },
});
