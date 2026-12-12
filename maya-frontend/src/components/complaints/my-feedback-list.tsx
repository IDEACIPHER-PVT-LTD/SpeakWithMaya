import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView } from 'react-native';
import { fontStyle } from '@/theme/fonts';
import { authService, type MyComplaint } from '@/services/auth/auth-service';

function formatDate(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

/**
 * The learner's earlier messages to the team, with status and any reply.
 * Shown inside the Account complaint popup (derived layout, see design/manifest.md).
 * Renders nothing until the learner has sent at least one message.
 */
export function MyFeedbackList({ visible, refreshKey = 0 }: { visible: boolean; refreshKey?: number }) {
  const [items, setItems] = useState<MyComplaint[]>([]);

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    void authService.getMyComplaints().then((list) => {
      if (!cancelled) setItems(list);
    });
    return () => {
      cancelled = true;
    };
  }, [visible, refreshKey]);

  if (items.length === 0) return null;

  return (
    <View style={styles.wrap}>
      <Text style={styles.heading}>Your messages</Text>
      <ScrollView style={styles.scroll} nestedScrollEnabled>
        {items.map((c) => {
          const fixed = c.status === 'resolved';
          return (
            <View key={c.id} style={styles.item}>
              <View style={styles.row}>
                <Text style={styles.date}>{formatDate(c.createdAt)}</Text>
                <View style={[styles.badge, fixed ? styles.badgeFixed : styles.badgeOpen]}>
                  <Text style={[styles.badgeText, fixed ? styles.badgeTextFixed : styles.badgeTextOpen]}>
                    {fixed ? 'Fixed' : 'Open'}
                  </Text>
                </View>
              </View>
              <Text style={styles.message} numberOfLines={3}>
                {c.message}
              </Text>
              {fixed && c.adminReply ? (
                <View style={styles.reply}>
                  <Text style={styles.replyLabel}>Our reply</Text>
                  <Text style={styles.replyText}>{c.adminReply}</Text>
                </View>
              ) : null}
            </View>
          );
        })}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { marginBottom: 16 },
  heading: { ...fontStyle('inter', 'semiBold'), fontSize: 13.5, color: '#0C1B33', marginBottom: 8 },
  scroll: { maxHeight: 220 },
  item: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 8,
  },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 },
  date: { ...fontStyle('inter', 'regular'), fontSize: 12, color: '#94A3B8' },
  badge: { borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 },
  badgeFixed: { backgroundColor: '#DCFCE7' },
  badgeOpen: { backgroundColor: '#F1F5F9' },
  badgeText: { ...fontStyle('inter', 'semiBold'), fontSize: 11 },
  badgeTextFixed: { color: '#15803D' },
  badgeTextOpen: { color: '#64748B' },
  message: { ...fontStyle('inter', 'regular'), fontSize: 13.5, lineHeight: 19, color: '#334155' },
  reply: { marginTop: 8, borderRadius: 10, backgroundColor: '#F3F6FF', padding: 10 },
  replyLabel: { ...fontStyle('inter', 'semiBold'), fontSize: 12, color: '#2F5BFF', marginBottom: 2 },
  replyText: { ...fontStyle('inter', 'medium'), fontSize: 13.5, lineHeight: 19, color: '#0C1B33' },
});
