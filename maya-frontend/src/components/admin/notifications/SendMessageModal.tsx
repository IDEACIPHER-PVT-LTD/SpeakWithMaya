import React, { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { fontStyle } from '@/theme/fonts';
import { mayaAlert } from '@/components/ui/alert-modal';
import { notificationsAdminApi } from '@/services/admin/notifications-admin-api';
import { EMAIL_FROM, buildAudience, type PlanFilter, type Who } from '@/services/admin/notifications-admin';
import { AdminModal, Chips, Columns, Field, TEAL_DARK, Toggle, adminStyles as s } from './shared';

export const LINKS = [
  { value: '', label: 'Nothing' },
  { value: '/dashboard', label: 'Home' },
  { value: '/roadmap', label: 'Roadmap' },
  { value: '/history', label: 'History' },
  { value: '/upgrade', label: 'Premium' },
  { value: '/account', label: 'Account' },
];

const WHO: { value: Who; label: string }[] = [
  { value: 'all', label: 'Everyone' },
  { value: 'active', label: 'Active recently' },
  { value: 'inactive', label: 'Away' },
  { value: 'user', label: 'One learner' },
];

export const PLANS: { value: PlanFilter; label: string }[] = [
  { value: 'all', label: 'All plans' },
  { value: 'starter', label: 'Starter' },
  { value: 'premium', label: 'Premium' },
];

/**
 * A one-off message to a group of learners: an item in the app (For you on Home) and a push when
 * they aren't in the app. One title and message, sent exactly as typed, in any language.
 */
export function SendMessageModal({ visible, stacked, onClose, onSent }: { visible: boolean; stacked: boolean; onClose: () => void; onSent: () => void }) {
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [link, setLink] = useState('');
  const [kind, setKind] = useState<'news' | 'offer'>('news');
  const [email, setEmail] = useState(false);
  const [isTest, setIsTest] = useState(false);
  const [who, setWho] = useState<Who>('active');
  const [plan, setPlan] = useState<PlanFilter>('all');
  const [days, setDays] = useState('14');
  const [phone, setPhone] = useState('');
  const [count, setCount] = useState<number | null>(null);
  const [busy, setBusy] = useState<'count' | 'send' | null>(null);
  const [error, setError] = useState('');

  // Any change to who it goes to makes the last count stale.
  const change = <T,>(setter: (v: T) => void) => (v: T) => {
    setter(v);
    setCount(null);
  };

  const audience = () => buildAudience({ who, plan, days, phone });

  const countLearners = async () => {
    const a = audience();
    if (typeof a === 'string') return setError(a);
    setError('');
    setBusy('count');
    try {
      setCount((await notificationsAdminApi.preview(a)).learners);
    } catch (e: any) {
      setError(e?.message || 'Could not count learners.');
    } finally {
      setBusy(null);
    }
  };

  const send = async () => {
    if (!title.trim() || !body.trim()) return setError('Write a title and a message.');
    const a = audience();
    if (typeof a === 'string') return setError(a);
    setError('');
    setBusy('send');
    try {
      const n = (await notificationsAdminApi.preview(a)).learners;
      setCount(n);
      if (n === 0) {
        setError('No learners match. Nothing was sent.');
        return;
      }
      const ok = await mayaAlert.confirm({
        title: `Send to ${n} learner${n === 1 ? '' : 's'}?`,
        message:
          (kind === 'offer'
            ? 'Each learner gets it in the app. Only learners who allowed offers get a push.'
            : 'Each learner gets it in the app, and a push when they aren’t in it (not between 9 PM and 8 AM).') +
          (email ? ` It is also emailed from ${EMAIL_FROM[kind]}.` : '') +
          ' This can’t be undone.',
        confirmText: 'Send',
        cancelText: 'Cancel',
        type: 'warning',
      });
      if (!ok) return;
      const r = await notificationsAdminApi.send({ title: title.trim(), body: body.trim(), link: link || undefined, kind, email, isTest, audience: a });
      setTitle('');
      setBody('');
      setCount(null);
      onSent();
      await mayaAlert.success(
        isTest
          ? `Test notification queued for ${r.learners} learner${r.learners === 1 ? '' : 's'}. It won't appear in Sent messages.`
          : `Queued for ${r.learners} learner${r.learners === 1 ? '' : 's'}. They're reached within a minute or so; progress shows under Sent.`,
        'Sent',
      );
    } catch (e: any) {
      setError(e?.message || 'Could not send.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <AdminModal
      visible={visible}
      onClose={onClose}
      title="Send a message"
      sub="Learners see it on Home under For you, and get a push when they aren’t in the app. It goes exactly as you write it, in any language."
    >
      <Columns stacked={stacked} gap={22}>
        <View style={{ gap: 16 }}>
          <Field label="Title" aside={<Text style={s.fieldHint}>{title.length}/80</Text>}>
            <TextInput style={s.input} value={title} onChangeText={setTitle} maxLength={80} placeholder="New conversations are here" placeholderTextColor="#94a3b8" />
          </Field>
          <Field label="Message" aside={<Text style={s.fieldHint}>{body.length}/200</Text>}>
            <TextInput
              style={[s.input, s.multi, { height: 110 }]}
              value={body}
              onChangeText={setBody}
              maxLength={200}
              multiline
              placeholder="Try ordering at a café with Maya today."
              placeholderTextColor="#94a3b8"
            />
          </Field>
          <Field label="Opens" hint="Where a tap takes the learner.">
            <Chips options={LINKS} value={link} onChange={setLink} />
          </Field>
          <Field label="Type" hint={kind === 'offer' ? 'Pushes only to learners who allowed offers.' : 'Follows the learner’s progress switch.'}>
            <Chips
              options={[
                { value: 'news', label: 'News' },
                { value: 'offer', label: 'Offer' },
              ]}
              value={kind}
              onChange={setKind}
            />
          </Field>
          <Field label="Email" hint={email ? `From ${EMAIL_FROM[kind]}, Only to learners with an email address who haven’t turned these emails off; at most 2 such emails a week each.` : 'Off: in the app and by push only.'}>
            <Toggle on={email} onPress={() => setEmail(!email)} label="Also send by email" />
          </Field>
          <Field label="Test notification" hint={isTest ? 'On: sends as usual for testing, without showing under Sent messages.' : 'Off: recorded in Sent messages.'}>
            <Toggle on={isTest} onPress={() => setIsTest(!isTest)} label="Hide from Sent messages" />
          </Field>
        </View>

        <View style={styles.panel}>
          <Text style={styles.section}>Who gets it</Text>
          <Chips options={WHO} value={who} onChange={change(setWho)} />
          {who === 'user' ? (
            <Field label="Phone number">
              <TextInput style={[s.input, s.short]} value={phone} onChangeText={change(setPhone)} keyboardType="phone-pad" placeholder="077 123 4567" placeholderTextColor="#94a3b8" />
            </Field>
          ) : (
            <>
              {who !== 'all' && (
                <Field label={who === 'active' ? 'Chatted in the last … days' : 'No chat for … days or more'}>
                  <TextInput style={[s.input, s.short]} value={days} onChangeText={change(setDays)} keyboardType="number-pad" />
                </Field>
              )}
              <Field label="Plan">
                <Chips options={PLANS} value={plan} onChange={change(setPlan)} />
              </Field>
            </>
          )}
          <View style={s.divider} />
          <View style={styles.reach}>
            <Text style={styles.reachLabel}>Reaches</Text>
            <Text style={styles.reachNumber}>{count === null ? '–' : `${count} learner${count === 1 ? '' : 's'}`}</Text>
            <Pressable onPress={countLearners} disabled={!!busy} style={({ pressed }) => [s.btnGhost, styles.countBtn, pressed && { opacity: 0.7 }]}>
              {busy === 'count' ? <ActivityIndicator size="small" color={TEAL_DARK} /> : <Text style={s.btnGhostText}>Count</Text>}
            </Pressable>
          </View>
          {!!error && <Text style={s.inlineError}>{error}</Text>}
          <Pressable onPress={send} disabled={!!busy} style={({ pressed }) => [s.btnPrimary, { alignSelf: 'stretch' }, !!busy && { opacity: 0.6 }, pressed && { opacity: 0.85 }]}>
            {busy === 'send' ? <ActivityIndicator size="small" color="#fff" /> : <Text style={s.btnPrimaryText}>Send message</Text>}
          </Pressable>
        </View>
      </Columns>
    </AdminModal>
  );
}

const styles = StyleSheet.create({
  section: { ...fontStyle('inter', 'bold'), fontSize: 14, color: '#0f172a' },
  panel: { backgroundColor: '#f8fafc', borderRadius: 12, borderWidth: 1, borderColor: '#e2e8f0', padding: 16, gap: 16 },
  reach: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  reachLabel: { ...fontStyle('inter', 'medium'), fontSize: 13, color: '#64748b' },
  reachNumber: { ...fontStyle('inter', 'bold'), fontSize: 15, color: '#0f172a', marginRight: 'auto' },
  countBtn: { height: 36 },
});
