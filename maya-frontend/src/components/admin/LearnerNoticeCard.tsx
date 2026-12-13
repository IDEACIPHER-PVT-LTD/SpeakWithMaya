import React, { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { fontStyle } from '@/theme/fonts';
import { getBackendBaseUrl } from '@/hooks/useLiveCall';
import { AdminAuthStore } from '@/services/store/admin-auth-store';
import { mayaAlert } from '@/components/ui/alert-modal';

type Kind = 'maintenance' | 'announce';

/** "YYYY-MM-DD HH:mm" in Sri Lanka time → ISO with +05:30, or null when not that shape. */
export function colomboIso(input: string): string | null {
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2})$/.exec(input.trim());
  if (!m) return null;
  const iso = `${m[1]}T${m[2]}:${m[3]}:00+05:30`;
  return Number.isNaN(Date.parse(iso)) ? null : iso;
}

/**
 * Tells learners about planned downtime (urgent bar on Home for learners active today, push when
 * away) or new conversations (For-you card for learners active in 14 days, push when away).
 * The admin types the text; learners see it exactly as typed.
 */
export function LearnerNoticeCard() {
  const [kind, setKind] = useState<Kind>('maintenance');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [startsAt, setStartsAt] = useState('');
  const [endsAt, setEndsAt] = useState('');
  const [sending, setSending] = useState(false);

  const send = async () => {
    if (!title.trim() || !body.trim()) {
      await mayaAlert.error('Type a title and a message.');
      return;
    }
    const payload: Record<string, string> = { title: title.trim(), body: body.trim() };
    if (kind === 'maintenance') {
      const s = colomboIso(startsAt);
      const e = colomboIso(endsAt);
      if (!s || !e) {
        await mayaAlert.error('Write the start and end as YYYY-MM-DD HH:mm (Sri Lanka time).');
        return;
      }
      payload.startsAt = s;
      payload.endsAt = e;
    }
    const ok = await mayaAlert.confirm({
      title: kind === 'maintenance' ? 'Tell learners about downtime?' : 'Announce new conversations?',
      message:
        kind === 'maintenance'
          ? 'Learners active today get this on Home, and a push if they are not in the app.'
          : 'Learners active in the last 14 days get this on Home, and a push if they are not in the app.',
      confirmText: 'Send',
    });
    if (!ok) return;
    setSending(true);
    try {
      const res = await fetch(`${getBackendBaseUrl()}/v1/admin/notifications/${kind === 'maintenance' ? 'maintenance' : 'announce'}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-admin-token': AdminAuthStore.getToken() || '' },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(Array.isArray(data?.message) ? data.message.join(', ') : data?.message || `Failed (${res.status})`);
      await mayaAlert.success(`Sent to ${data.learners ?? 0} learners.`, 'Sent');
      setTitle('');
      setBody('');
    } catch (e: any) {
      await mayaAlert.error(e?.message || 'Could not send.');
    } finally {
      setSending(false);
    }
  };

  return (
    <View style={styles.card}>
      <Text style={styles.heading}>Tell learners</Text>
      <View style={styles.tabs}>
        {(['maintenance', 'announce'] as const).map((k) => (
          <Pressable key={k} onPress={() => setKind(k)} style={[styles.tab, kind === k && styles.tabActive]} accessibilityRole="button">
            <Text style={[styles.tabText, kind === k && styles.tabTextActive]}>{k === 'maintenance' ? 'Planned downtime' : 'New conversations'}</Text>
          </Pressable>
        ))}
      </View>
      <TextInput value={title} onChangeText={setTitle} placeholder="Title (max 80)" maxLength={80} style={styles.input} placeholderTextColor="#94A3B8" />
      <TextInput value={body} onChangeText={setBody} placeholder="Message (max 200)" maxLength={200} multiline style={[styles.input, styles.multi]} placeholderTextColor="#94A3B8" />
      {kind === 'maintenance' && (
        <View style={styles.row}>
          <TextInput value={startsAt} onChangeText={setStartsAt} placeholder="Start: 2026-12-14 01:00" style={[styles.input, styles.half]} placeholderTextColor="#94A3B8" />
          <TextInput value={endsAt} onChangeText={setEndsAt} placeholder="End: 2026-12-14 02:00" style={[styles.input, styles.half]} placeholderTextColor="#94A3B8" />
        </View>
      )}
      <Pressable onPress={send} disabled={sending} style={[styles.button, sending && styles.disabled]} accessibilityRole="button">
        {sending ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.buttonText}>Send</Text>}
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: '#FFFFFF', borderRadius: 16, borderWidth: 1, borderColor: '#E2E8F0', padding: 20, gap: 12 },
  heading: { ...fontStyle('outfit', 'bold'), fontSize: 18, color: '#0F172A' },
  tabs: { flexDirection: 'row', gap: 8 },
  tab: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10, backgroundColor: '#F1F5F9' },
  tabActive: { backgroundColor: '#E6EDFF' },
  tabText: { ...fontStyle('inter', 'semiBold'), fontSize: 13, color: '#64748B' },
  tabTextActive: { color: '#0D4EFD' },
  input: { borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, ...fontStyle('inter', 'regular'), fontSize: 14, color: '#0F172A' },
  multi: { minHeight: 72, textAlignVertical: 'top' },
  row: { flexDirection: 'row', gap: 8 },
  half: { flex: 1 },
  button: { height: 44, borderRadius: 12, backgroundColor: '#0D4EFD', alignItems: 'center', justifyContent: 'center' },
  disabled: { opacity: 0.6 },
  buttonText: { ...fontStyle('inter', 'bold'), fontSize: 14, color: '#FFFFFF' },
});
