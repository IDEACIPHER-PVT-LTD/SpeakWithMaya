import React from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { fontStyle } from '@/theme/fonts';
import type { InboxItem } from '@/services/notifications/inbox-model';
import { InboxList } from './inbox-list';

/** Desktop: a 400 px panel under the bell (canvas DesktopInbox board). `anchor` is the bell's window position. */
export function NotificationsPanel({
  visible,
  items,
  anchor,
  onClose,
  onReadAll,
  onPress,
}: {
  visible: boolean;
  items: InboxItem[];
  anchor: { top: number; right: number };
  onClose: () => void;
  onReadAll: () => void;
  onPress: (item: InboxItem) => void;
}) {
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close notifications" />
      <View style={[styles.panel, { top: anchor.top, right: anchor.right }]} accessibilityViewIsModal accessibilityLabel="Notifications">
        <View style={styles.header}>
          <Text style={styles.title} accessibilityRole="header">
            Notifications
          </Text>
          <Pressable onPress={onReadAll} accessibilityRole="button" style={styles.readAll}>
            <Text style={styles.readAllText}>Mark all as read</Text>
          </Pressable>
        </View>
        <ScrollView contentContainerStyle={styles.content}>
          <InboxList items={items} onPress={onPress} />
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  panel: {
    position: 'absolute',
    width: 400,
    maxHeight: 560,
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    shadowColor: '#000',
    shadowOpacity: 0.16,
    shadowRadius: 28,
    shadowOffset: { width: 0, height: 12 },
    elevation: 16,
    overflow: 'hidden',
  },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingTop: 16, paddingHorizontal: 18, paddingBottom: 6 },
  title: { ...fontStyle('outfit', 'bold'), fontSize: 19, color: '#0C1B33' },
  readAll: { paddingVertical: 6 },
  readAllText: { ...fontStyle('inter', 'semiBold'), fontSize: 13, color: '#0D4EFD' },
  content: { paddingHorizontal: 10, paddingBottom: 12 },
});
