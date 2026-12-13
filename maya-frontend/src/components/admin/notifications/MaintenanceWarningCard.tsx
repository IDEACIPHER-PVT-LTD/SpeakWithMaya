import React, { useState } from 'react';
import { ActivityIndicator, Pressable, Text, TextInput, View } from 'react-native';
import { mayaAlert } from '@/components/ui/alert-modal';
import { notificationsAdminApi } from '@/services/admin/notifications-admin-api';
import { maintenanceWindow } from '@/services/admin/notifications-admin';
import { CardHeader, Columns, Field, adminStyles as s } from './shared';

/**
 * Admin › Maintenance & SMS: tells learners about planned downtime before it starts, as a push and
 * an item at the top of Home that leaves when the downtime ends. The maintenance screen itself is
 * the switch above it on the same page.
 */
export function MaintenanceWarningCard({ stacked }: { stacked: boolean }) {
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const send = async () => {
    if (!title.trim() || !body.trim()) return setError('Write a title and a message.');
    const window = maintenanceWindow(start, end);
    if (typeof window === 'string') return setError(window);
    setError('');
    const ok = await mayaAlert.confirm({
      title: 'Tell learners about the downtime?',
      message: 'Every learner active today gets it at the top of Home, and a push if they aren’t in the app. It goes out even while notifications are paused. This can’t be undone.',
      confirmText: 'Send',
      cancelText: 'Cancel',
      type: 'warning',
    });
    if (!ok) return;
    setBusy(true);
    try {
      const r = await notificationsAdminApi.maintenance({ title: title.trim(), body: body.trim(), ...window });
      setTitle('');
      setBody('');
      await mayaAlert.success(`Sent to ${r.learners} learner${r.learners === 1 ? '' : 's'}.`, 'Sent');
    } catch (e: any) {
      setError(e?.message || 'Could not send.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={s.card}>
      <CardHeader
        title="Tell learners before downtime"
        sub="A heads-up as a push and at the top of Home for learners active today. It leaves Home when the downtime ends. Sent as you write it."
      />
      <Columns stacked={stacked}>
        <Field label="Title" aside={<Text style={s.fieldHint}>{title.length}/80</Text>}>
          <TextInput style={s.input} value={title} onChangeText={setTitle} maxLength={80} placeholder="Maya is taking a short break" placeholderTextColor="#94a3b8" />
        </Field>
        <Field label="Message" aside={<Text style={s.fieldHint}>{body.length}/200</Text>}>
          <TextInput
            style={[s.input, s.multi]}
            value={body}
            onChangeText={setBody}
            maxLength={200}
            multiline
            placeholder="Chats are paused from 10 PM to 11:30 PM tonight for an update."
            placeholderTextColor="#94a3b8"
          />
        </Field>
      </Columns>
      <Columns stacked={stacked}>
        <Field label="Starts (Colombo time)">
          <TextInput style={s.input} value={start} onChangeText={setStart} placeholder="2026-12-20 22:00" placeholderTextColor="#94a3b8" />
        </Field>
        <Field label="Ends (Colombo time)" hint="The notice leaves Home at this time.">
          <TextInput style={s.input} value={end} onChangeText={setEnd} placeholder="2026-12-20 23:30" placeholderTextColor="#94a3b8" />
        </Field>
      </Columns>
      {!!error && <Text style={s.inlineError}>{error}</Text>}
      <View style={s.actions}>
        <Pressable onPress={send} disabled={busy} style={({ pressed }) => [s.btnPrimary, busy && { opacity: 0.6 }, pressed && { opacity: 0.85 }]}>
          {busy ? <ActivityIndicator size="small" color="#fff" /> : <Text style={s.btnPrimaryText}>Send heads-up</Text>}
        </Pressable>
      </View>
    </View>
  );
}
