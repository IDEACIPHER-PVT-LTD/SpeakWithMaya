import React, { useEffect, useRef } from 'react';
import { Animated, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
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
  const anim = useRef(new Animated.Value(0)).current;
  const insets = useSafeAreaInsets();

  useEffect(() => {
    if (visible) {
      anim.setValue(0);
      Animated.spring(anim, {
        toValue: 1,
        tension: 65,
        friction: 11,
        useNativeDriver: Platform.OS !== 'web',
      }).start();
    }
  }, [visible, anim]);

  return (
    <Modal visible={visible} transparent statusBarTranslucent animationType="none" onRequestClose={onClose}>
      <View style={styles.root}>
        <Animated.View
          style={[
            StyleSheet.absoluteFill,
            styles.backdrop,
            {
              opacity: anim.interpolate({
                inputRange: [0, 1],
                outputRange: [0, 1],
                extrapolate: 'clamp',
              }),
            },
          ]}
        >
          <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close notifications" />
        </Animated.View>
        <Animated.View
          style={[
            styles.sheet,
            {
              transform: [
                {
                  translateY: anim.interpolate({
                    inputRange: [0, 1],
                    outputRange: [680, 0],
                  }),
                },
              ],
            },
          ]}
          accessibilityViewIsModal
          accessibilityLabel="Notifications"
        >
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
          <ScrollView
            style={styles.scroll}
            contentContainerStyle={[styles.content, { paddingBottom: Math.max(insets.bottom, 16) + 8 }]}
          >
            <InboxList items={items} onPress={onPress} />
          </ScrollView>
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: 'flex-end' },
  backdrop: { backgroundColor: 'rgba(15,23,42,0.38)' },
  sheet: {
    height: 640,
    maxHeight: '92%',
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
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
