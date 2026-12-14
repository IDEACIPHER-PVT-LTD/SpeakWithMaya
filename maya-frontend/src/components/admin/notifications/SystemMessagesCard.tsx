import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { fontStyle } from '@/theme/fonts';
import { SYSTEM_MESSAGES, type SystemChannel, type SystemMessage } from '@/services/admin/notifications-admin';
import { CardHeader, Tag, adminStyles as s } from './shared';

const CHANNEL: Record<SystemChannel, string> = { push_inapp: 'Push and in-app', inapp: 'In-app', email: 'Email' };

const GROUPS: { label: string; sub: string; pick: (m: SystemMessage) => boolean }[] = [
  { label: 'In the app', sub: 'Built from the learner’s numbers, part of a screen, or written somewhere else.', pick: (m) => m.channel !== 'email' },
  { label: 'Emails', sub: 'Each has its own text; learners can stop the non-billing ones from the link in the email.', pick: (m) => m.channel === 'email' },
];

/** Every message that isn't edited under Automatic messages, and why. */
export function SystemMessagesCard() {
  return (
    <View style={s.card}>
      <CardHeader title="System messages" sub="Messages Maya also sends that aren’t edited on this page, and why." />
      {GROUPS.map((g) => (
        <View key={g.label} style={{ gap: 10 }}>
          <View style={{ gap: 2 }}>
            <Text style={styles.group}>{g.label}</Text>
            <Text style={s.rowMeta}>{g.sub}</Text>
          </View>
          {SYSTEM_MESSAGES.filter(g.pick).map((m) => (
            <View key={m.key} style={styles.item}>
              <View style={styles.titleRow}>
                <Text style={s.rowTitle}>{m.label}</Text>
                <Tag label={CHANNEL[m.channel]} />
              </View>
              <Text style={s.rowMeta}>{m.when}</Text>
              <Text style={[s.rowMeta, { color: '#94a3b8' }]}>{m.why}</Text>
            </View>
          ))}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  group: { ...fontStyle('inter', 'semiBold'), fontSize: 13, color: '#334155', marginTop: 4 },
  item: { borderWidth: 1, borderColor: '#e2e8f0', borderRadius: 12, padding: 14, gap: 4 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 2 },
});
