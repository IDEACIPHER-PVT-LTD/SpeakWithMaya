import React from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { fontStyle } from '@/theme/fonts';
import type { InboxItem } from '@/services/notifications/inbox-model';
import { InboxList } from './inbox-list';

/** Phone: the bell opens this bottom sheet (canvas Main board). */
export function NotificationsSheet({
  visible,
  items,
  onClose,
  onReadAll,
  onPress,
}: {
  visible: boolean;
  items: InboxItem[];
  onClose: () => void;
  onReadAll: () => void;
  onPress: (item: InboxItem) => void;
}) {
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.root}>
        <Pressable style={[StyleSheet.absoluteFill, styles.backdrop]} onPress={onClose} accessibilityLabel="Close notifications" />
        <View style={styles.sheet} accessibilityViewIsModal accessibilityLabel="Notifications">
          <View style={styles.handle} />
          <View style={styles.header}>
            <Text style={styles.title} accessibilityRole="header">
              Notifications
            </Text>
            <View style={styles.actions}>
              <Pressable onPress={onReadAll} style={styles.readAll} accessibilityRole="button">
                <Text style={styles.readAllText}>Mark all as read</Text>
              </Pressable>
              <Pressable onPress={onClose} style={styles.close} accessibilityRole="button" accessibilityLabel="Close">
                <Ionicons name="close" size={16} color="#475569" />
              </Pressable>
            </View>
          </View>
          <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
            <InboxList items={items} onPress={onPress} />
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: 'flex-end' },
  backdrop: { backgroundColor: 'rgba(15,23,42,0.45)' },
  sheet: {
    height: 640,
    maxHeight: '92%',
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    shadowColor: '#000',
    shadowOpacity: 0.16,
    shadowRadius: 28,
    shadowOffset: { width: 0, height: -12 },
    elevation: 16,
  },
  handle: { alignSelf: 'center', width: 40, height: 5, borderRadius: 3, backgroundColor: '#E2E8F0', marginTop: 10 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingTop: 14, paddingHorizontal: 20, paddingBottom: 4 },
  title: { ...fontStyle('outfit', 'bold'), fontSize: 22, color: '#0C1B33' },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  readAll: { height: 34, paddingHorizontal: 6, justifyContent: 'center' },
  readAllText: { ...fontStyle('inter', 'semiBold'), fontSize: 13, color: '#0D4EFD' },
  close: { width: 34, height: 34, borderRadius: 17, backgroundColor: '#F1F5F9', alignItems: 'center', justifyContent: 'center' },
  scroll: { flex: 1 },
  content: { paddingHorizontal: 14, paddingBottom: 16 },
});
