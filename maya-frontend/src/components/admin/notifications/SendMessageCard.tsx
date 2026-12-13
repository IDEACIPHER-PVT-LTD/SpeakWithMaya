import React, { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { fontStyle } from '@/theme/fonts';
import { mayaAlert } from '@/components/ui/alert-modal';
import { notificationsAdminApi } from '@/services/admin/notifications-admin-api';
import {
  LANG_NAME,
  buildAudience,
  customTexts,
  languagesSent,
  type Lang,
  type LanguageMode,
  type PlanFilter,
  type Text as Copy,
  type Who,
} from '@/services/admin/notifications-admin';
import { CardHeader, Chips, Columns, Field, TEAL_DARK, Tag, adminStyles as s } from './shared';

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

const PLACEHOLDER: Record<Lang, Copy> = {
  si: { title: 'අලුත් conversations ආවා', body: 'අද මායා එක්ක café එකක order කරන්න practice කරමු.' },
  en: { title: 'New conversations are here', body: 'Try ordering at a café with Maya today.' },
};

const EMPTY: Copy = { title: '', body: '' };

/**
 * A custom message to a group of learners: an item in the app (For you on Home) and a push when
 * they aren't in the app, in each learner's language. The push follows the learner's switches,
 * quiet hours and daily limits.
 */
export function SendMessageCard({ languageMode, stacked, onSent }: { languageMode: LanguageMode; stacked: boolean; onSent: () => void }) {
  const [texts, setTexts] = useState<Record<Lang, Copy>>({ si: EMPTY, en: EMPTY });
  const [link, setLink] = useState('');
  const [kind, setKind] = useState<'news' | 'offer'>('news');
  const [who, setWho] = useState<Who>('active');
  const [plan, setPlan] = useState<PlanFilter>('all');
  const [days, setDays] = useState('14');
  const [phone, setPhone] = useState('');
  const [count, setCount] = useState<number | null>(null);
  const [busy, setBusy] = useState<'count' | 'send' | null>(null);
  const [error, setError] = useState('');
  const needed = languagesSent(languageMode);

  const set = (lang: Lang, field: keyof Copy) => (v: string) => setTexts((t) => ({ ...t, [lang]: { ...t[lang], [field]: v } }));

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
    const message = customTexts(languageMode, texts.si, texts.en);
    if (typeof message === 'string') return setError(message);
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
          kind === 'offer'
            ? 'Each learner gets it in the app. Only learners who allowed offers get a push. This can’t be undone.'
            : 'Each learner gets it in the app, and a push when they aren’t in it (not between 9 PM and 8 AM). This can’t be undone.',
        confirmText: 'Send',
        cancelText: 'Cancel',
        type: 'warning',
      });
      if (!ok) return;
      const r = await notificationsAdminApi.send({ ...message, link: link || undefined, kind, audience: a });
      setTexts({ si: EMPTY, en: EMPTY });
      setCount(null);
      onSent();
      await mayaAlert.success(`Queued for ${r.learners} learner${r.learners === 1 ? '' : 's'}. They're reached within a minute or so; progress shows under Sent.`, 'Sent');
    } catch (e: any) {
      setError(e?.message || 'Could not send.');
    } finally {
      setBusy(null);
    }
  };

  const message = (
    <View style={{ gap: 16 }}>
      <Text style={styles.section}>Message</Text>
      {(['si', 'en'] as Lang[]).map((lang) => (
        <View key={lang} style={styles.langBox}>
          <View style={styles.langHead}>
            <Text style={styles.langName}>{LANG_NAME[lang]}</Text>
            {needed.includes(lang) ? <Tag label="Needed" tone="teal" /> : <Tag label="Optional: not sent now" />}
          </View>
          <Field label="Title" aside={<Text style={s.fieldHint}>{texts[lang].title.length}/80</Text>}>
            <TextInput style={s.input} value={texts[lang].title} onChangeText={set(lang, 'title')} maxLength={80} placeholder={PLACEHOLDER[lang].title} placeholderTextColor="#94a3b8" />
          </Field>
          <Field label="Message" aside={<Text style={s.fieldHint}>{texts[lang].body.length}/200</Text>}>
            <TextInput
              style={[s.input, s.multi]}
              value={texts[lang].body}
              onChangeText={set(lang, 'body')}
              maxLength={200}
              multiline
              placeholder={PLACEHOLDER[lang].body}
              placeholderTextColor="#94a3b8"
            />
          </Field>
        </View>
      ))}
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
    </View>
  );

  const recipients = (
    <View style={[styles.panel, { gap: 16 }]}>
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
  );

  return (
    <View style={s.card}>
      <CardHeader
        title="Send a message"
        sub="Learners see it on Home under For you, and get a push when they aren’t in the app, in their own language. Pushes follow each learner’s switches, wait until 8 AM at night, and count toward the daily limit."
      />
      <Columns stacked={stacked} gap={20}>
        {message}
        {recipients}
      </Columns>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { ...fontStyle('inter', 'bold'), fontSize: 14, color: '#0f172a' },
  langBox: { borderWidth: 1, borderColor: '#e2e8f0', borderRadius: 12, padding: 14, gap: 12 },
  langHead: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  langName: { ...fontStyle('inter', 'semiBold'), fontSize: 13.5, color: '#0f172a' },
  panel: { backgroundColor: '#f8fafc', borderRadius: 12, borderWidth: 1, borderColor: '#e2e8f0', padding: 16 },
  reach: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  reachLabel: { ...fontStyle('inter', 'medium'), fontSize: 13, color: '#64748b' },
  reachNumber: { ...fontStyle('inter', 'bold'), fontSize: 15, color: '#0f172a', marginRight: 'auto' },
  countBtn: { height: 36 },
});
