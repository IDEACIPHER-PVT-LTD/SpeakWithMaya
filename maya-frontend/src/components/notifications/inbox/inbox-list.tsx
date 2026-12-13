import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { fontStyle } from '@/theme/fonts';
import { bellGroups, type InboxItem } from '@/services/notifications/inbox-model';
import { InboxRow } from './inbox-row';

/** Today / Earlier groups and the 30-day footer, shared by the phone sheet and the desktop panel. */
export function InboxList({ items, onPress }: { items: InboxItem[]; onPress: (item: InboxItem) => void }) {
  const now = new Date();
  const groups = bellGroups(items, now);
  return (
    <View>
      {groups.map((g) => (
        <View key={g.label}>
          <Text style={styles.group}>{g.label}</Text>
          {g.items.map((i) => (
            <InboxRow key={i.id} item={i} now={now} onPress={onPress} />
          ))}
        </View>
      ))}
      <Text style={styles.footer}>Messages stay here for 30 days.</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  group: { ...fontStyle('inter', 'semiBold'), fontSize: 12, color: '#94a3b8', paddingTop: 12, paddingHorizontal: 4, paddingBottom: 6 },
  footer: { ...fontStyle('inter', 'regular'), fontSize: 12, color: '#94a3b8', textAlign: 'center', paddingTop: 10, paddingBottom: 4 },
});
