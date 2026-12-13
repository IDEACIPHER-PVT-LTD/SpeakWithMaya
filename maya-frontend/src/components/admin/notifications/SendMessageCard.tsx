import React, { useState } from 'react';
import { ActivityIndicator, Pressable, Text, TextInput, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { mayaAlert } from '@/components/ui/alert-modal';
import { notificationsAdminApi } from '@/services/admin/notifications-admin-api';
import { buildAudience, type PlanFilter, type Who } from '@/services/admin/notifications-admin';
import { Chips, Field, adminStyles as s } from './shared';

const LINKS = [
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

const PLANS: { value: PlanFilter; label: string }[] = [
  { value: 'all', label: 'All plans' },
  { value: 'starter', label: 'Starter' },
  { value: 'premium', label: 'Premium' },
];

/**
 * A custom message to a group of learners: an item in the app (For you on Home) and a push when
 * they aren't in the app. The push follows the learner's switches, quiet hours and daily limits.
 */
export function SendMessageCard({ onSent }: { onSent: () => void }) {
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [link, setLink] = useState('');
  const [kind, setKind] = useState<'news' | 'offer'>('news');
  const [who, setWho] = useState<Who>('active');
  const [plan, setPlan] = useState<PlanFilter>('all');
  const [days, setDays] = useState('14');
  const [phone, setPhone] = useState('');
  const [count, setCount] = useState<number | null>(null);
  const [busy, setBusy] = useState<'count' | 'send' | null>(null);
  const [error, setError] = useState('');

  // Any change to who it goes to makes the last count stale.
  const change = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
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
    const a = audience();
    if (typeof a === 'string') return setError(a);
    if (!title.trim() || !body.trim()) return setError('Write a title and a message.');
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
          kind === 'offer'
            ? 'Each learner gets it in the app. Only learners who allowed offers get a push. This can’t be undone.'
            : 'Each learner gets it in the app, and a push when they aren’t in it (not between 9 PM and 8 AM). This can’t be undone.',
        confirmText: 'Send',
        cancelText: 'Cancel',
        type: 'warning',
      });
      if (!ok) return;
      const r = await notificationsAdminApi.send({ title: title.trim(), body: body.trim(), link: link || undefined, kind, audience: a });
      setTitle('');
      setBody('');
      setCount(null);
      onSent();
      await mayaAlert.success(`Queued for ${r.learners} learner${r.learners === 1 ? '' : 's'}. They're reached within a minute or so; progress shows in Sent messages below (press Reload).`, 'Sent');
    } catch (e: any) {
      setError(e?.message || 'Could not send.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <View style={s.card}>
      <View style={s.cardHeader}>
        <Feather name="send" size={18} color="#0f766e" />
        <Text style={s.cardTitle}>Send a message</Text>
      </View>
      <Text style={s.cardSub}>
        Learners see it on Home under For you, and get a push when they aren’t in the app. Pushes follow each learner’s switches, wait until 8 AM at night, and
        count toward the daily limit.
      </Text>

      <View style={s.formGrid}>
        <Field label="Title" hint={`${title.length}/80`}>
          <TextInput style={s.input} value={title} onChangeText={setTitle} maxLength={80} placeholder="New conversations are here" placeholderTextColor="#94a3b8" />
        </Field>
      </View>
      <View style={[s.formGrid, { marginTop: 12 }]}>
        <Field label="Message" hint={`${body.length}/200`}>
          <TextInput
            style={[s.input, s.multi]}
            value={body}
            onChangeText={setBody}
            maxLength={200}
            multiline
            placeholder="Try ordering at a café with Maya today."
            placeholderTextColor="#94a3b8"
          />
        </Field>
      </View>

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
      <Field label="Who gets it">
        <Chips options={WHO} value={who} onChange={change(setWho)} />
      </Field>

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

      {!!error && <Text style={s.inlineError}>{error}</Text>}

      <View style={s.actions}>
        <Text style={s.countText}>{count === null ? '' : `Reaches ${count} learner${count === 1 ? '' : 's'}`}</Text>
        <Pressable onPress={countLearners} disabled={!!busy} style={({ pressed }) => [s.btnGhost, pressed && { opacity: 0.7 }]}>
          {busy === 'count' ? <ActivityIndicator size="small" color="#0d9488" /> : <Text style={s.btnGhostText}>Count learners</Text>}
        </Pressable>
        <Pressable onPress={send} disabled={!!busy} style={({ pressed }) => [s.btnPrimary, !!busy && { opacity: 0.6 }, pressed && { opacity: 0.85 }]}>
          {busy === 'send' ? <ActivityIndicator size="small" color="#fff" /> : <Text style={s.btnPrimaryText}>Send</Text>}
        </Pressable>
      </View>
    </View>
  );
}
