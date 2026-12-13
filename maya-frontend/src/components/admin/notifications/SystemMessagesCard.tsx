import React, { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { fontStyle } from '@/theme/fonts';
import { mayaAlert } from '@/components/ui/alert-modal';
import { notificationsAdminApi } from '@/services/admin/notifications-admin-api';
import { SYSTEM_MESSAGES, maintenanceWindow, type SystemChannel, type SystemMessage } from '@/services/admin/notifications-admin';
import { CardHeader, Columns, Field, TEAL, Tag, adminStyles as s } from './shared';

const CHANNEL: Record<SystemChannel, string> = { push_inapp: 'Push and in-app', inapp: 'In-app', email: 'Email' };

const GROUPS: { label: string; sub: string; pick: (m: SystemMessage) => boolean }[] = [
  { label: 'You write these when you send them', sub: 'One text each time, sent as you typed it.', pick: (m) => !!m.send },
  { label: 'Built by the app', sub: 'Their text comes from the learner’s numbers or is part of a screen.', pick: (m) => !m.send && m.channel !== 'email' },
  { label: 'Emails', sub: 'Each has its own text; learners can stop the non-billing ones from the link in the email.', pick: (m) => m.channel === 'email' },
];

/** Every message the automatic-message editor can't change, and a way to send the two typed each time. */
export function SystemMessagesCard({ stacked }: { stacked: boolean }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <View style={s.card}>
      <CardHeader title="System messages" sub="Messages that aren’t edited in Automatic messages, and why. The maintenance notice and the new-conversations message are sent from here." />
      {GROUPS.map((g) => (
        <View key={g.label} style={{ gap: 10 }}>
          <View style={{ gap: 2 }}>
            <Text style={styles.group}>{g.label}</Text>
            <Text style={s.rowMeta}>{g.sub}</Text>
          </View>
          {SYSTEM_MESSAGES.filter(g.pick).map((m) => (
            <View key={m.key} style={[styles.item, open === m.key && styles.itemOpen]}>
              <View style={styles.head}>
                <View style={{ flex: 1, minWidth: 180, gap: 2 }}>
                  <View style={styles.titleRow}>
                    <Text style={s.rowTitle}>{m.label}</Text>
                    <Tag label={CHANNEL[m.channel]} />
                    {!m.send && <Tag label="Can’t edit" />}
                  </View>
                  <Text style={s.rowMeta}>{m.when}</Text>
                  <Text style={[s.rowMeta, { color: '#94a3b8' }]}>{m.why}</Text>
                </View>
                {m.send && open !== m.key && (
                  <Pressable onPress={() => setOpen(m.key)} accessibilityRole="button" style={({ pressed }) => [s.btnGhost, styles.sendBtn, pressed && { opacity: 0.7 }]}>
                    <Text style={[s.btnGhostText, { color: TEAL }]}>Write and send</Text>
                  </Pressable>
                )}
              </View>
              {m.send && open === m.key && <SendForm kind={m.send} stacked={stacked} onClose={() => setOpen(null)} />}
            </View>
          ))}
        </View>
      ))}
    </View>
  );
}

function SendForm({ kind, stacked, onClose }: { kind: 'maintenance' | 'announce'; stacked: boolean; onClose: () => void }) {
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const maintenance = kind === 'maintenance';

  const send = async () => {
    if (!title.trim() || !body.trim()) return setError('Write a title and a message.');
    const window = maintenance ? maintenanceWindow(start, end) : null;
    if (typeof window === 'string') return setError(window);
    setError('');
    const ok = await mayaAlert.confirm({
      title: maintenance ? 'Send the maintenance notice?' : 'Send the new-conversations message?',
      message: maintenance
        ? 'Every learner active today gets it at the top of Home, and a push if they aren’t in the app. It goes out even while sending is paused. This can’t be undone.'
        : 'Every learner active in the last 14 days gets it under For you, and a push if they aren’t in the app. While sending is paused it doesn’t go out. This can’t be undone.',
      confirmText: 'Send',
      cancelText: 'Cancel',
      type: 'warning',
    });
    if (!ok) return;
    setBusy(true);
    try {
      const text = { title: title.trim(), body: body.trim() };
      const r = maintenance && window ? await notificationsAdminApi.maintenance({ ...text, ...window }) : await notificationsAdminApi.announce(text);
      onClose();
      await mayaAlert.success(`Sent to ${r.learners} learner${r.learners === 1 ? '' : 's'}.`, 'Sent');
    } catch (e: any) {
      setError(e?.message || 'Could not send.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={{ gap: 14 }}>
      <Field label="Title" aside={<Text style={s.fieldHint}>{title.length}/80</Text>}>
        <TextInput
          style={s.input}
          value={title}
          onChangeText={setTitle}
          maxLength={80}
          placeholder={maintenance ? 'Maya is taking a short break' : 'New conversations are here'}
          placeholderTextColor="#94a3b8"
        />
      </Field>
      <Field label="Message" aside={<Text style={s.fieldHint}>{body.length}/200</Text>}>
        <TextInput
          style={[s.input, s.multi]}
          value={body}
          onChangeText={setBody}
          maxLength={200}
          multiline
          placeholder={maintenance ? 'Chats are paused from 10 PM to 11:30 PM tonight for an update.' : 'Try ordering at a café or booking a hotel with Maya.'}
          placeholderTextColor="#94a3b8"
        />
      </Field>
      {maintenance && (
        <Columns stacked={stacked}>
          <Field label="Starts (Colombo time)">
            <TextInput style={s.input} value={start} onChangeText={setStart} placeholder="2026-12-20 22:00" placeholderTextColor="#94a3b8" />
          </Field>
          <Field label="Ends (Colombo time)" hint="The notice leaves Home at this time.">
            <TextInput style={s.input} value={end} onChangeText={setEnd} placeholder="2026-12-20 23:30" placeholderTextColor="#94a3b8" />
          </Field>
        </Columns>
      )}
      <Text style={s.fieldHint}>Sent as typed, in one language, whatever the message language setting is.</Text>
      {!!error && <Text style={s.inlineError}>{error}</Text>}
      <View style={s.actions}>
        <Pressable onPress={onClose} disabled={busy} style={({ pressed }) => [s.btnGhost, pressed && { opacity: 0.7 }]}>
          <Text style={s.btnGhostText}>Cancel</Text>
        </Pressable>
        <Pressable onPress={send} disabled={busy} style={({ pressed }) => [s.btnPrimary, busy && { opacity: 0.6 }, pressed && { opacity: 0.85 }]}>
          {busy ? <ActivityIndicator size="small" color="#fff" /> : <Text style={s.btnPrimaryText}>Send</Text>}
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  group: { ...fontStyle('inter', 'semiBold'), fontSize: 13, color: '#334155', marginTop: 4 },
  item: { borderWidth: 1, borderColor: '#e2e8f0', borderRadius: 12, padding: 14, gap: 14 },
  itemOpen: { borderColor: '#99f6e4', backgroundColor: '#f0fdfa' },
  head: { flexDirection: 'row', alignItems: 'flex-start', flexWrap: 'wrap', gap: 12 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  sendBtn: { height: 36 },
});
