import React, { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import { fontStyle } from '@/theme/fonts';
import { mayaAlert } from '@/components/ui/alert-modal';
import { notificationsAdminApi, type RecurringBody } from '@/services/admin/notifications-admin-api';
import {
  EMAIL_FROM,
  HOURS,
  LANG_NAME,
  WEEKDAYS,
  audienceSummary,
  buildAudience,
  hourLabel,
  languagesSent,
  recurringProblem,
  scheduleSummary,
  type Frequency,
  type Lang,
  type LanguageMode,
  type PlanFilter,
  type RecurringMessage,
  type Text as Copy,
} from '@/services/admin/notifications-admin';
import { AdminModal, CardHeader, Chips, Columns, Field, Segmented, TEAL, Tag, Toggle, adminStyles as s } from './shared';
import { LINKS, PLANS } from './SendMessageModal';

type RecurringWho = 'all' | 'active' | 'inactive';

const WHO: { value: RecurringWho; label: string }[] = [
  { value: 'all', label: 'Everyone' },
  { value: 'active', label: 'Active recently' },
  { value: 'inactive', label: 'Away' },
];

const FREQUENCIES: { value: Frequency; label: string }[] = [
  { value: 'daily', label: 'Daily' },
  { value: 'weekly', label: 'Weekly' },
  { value: 'monthly', label: 'Monthly' },
];

const LANGS: Lang[] = ['si', 'en'];

/** The admin's own automatic messages: listed above the built-in ones, added and changed in a pop-up. */
export function RecurringMessagesCard({ items, languageMode, stacked, onChanged }: { items: RecurringMessage[]; languageMode: LanguageMode; stacked: boolean; onChanged: () => void }) {
  const [editing, setEditing] = useState<RecurringMessage | 'new' | null>(null);
  const sent = languagesSent(languageMode);

  return (
    <View style={s.card}>
      <CardHeader
        title="Your automatic messages"
        sub="Messages you write once and Maya sends on a schedule: every day, on one day a week or one day a month. Write the Sinhala and English; each learner gets the language the setting gives them."
        right={
          <Pressable onPress={() => setEditing('new')} accessibilityRole="button" style={({ pressed }) => [s.btnPrimary, styles.addBtn, pressed && { opacity: 0.85 }]}>
            <Feather name="plus" size={16} color="#fff" />
            <Text style={s.btnPrimaryText}>Add automatic message</Text>
          </Pressable>
        }
      />
      {items.length === 0 ? (
        <Text style={s.empty}>None yet. Add one to send a message every day, week or month.</Text>
      ) : (
        items.map((r) => (
          <View key={r.id} style={[styles.item, !r.enabled && { opacity: 0.65 }]}>
            <View style={styles.head}>
              <View style={{ flex: 1, minWidth: 200, gap: 2 }}>
                <View style={styles.titleRow}>
                  <Text style={s.rowTitle}>{r.name}</Text>
                  <Tag label={r.enabled ? 'On' : 'Off'} tone={r.enabled ? 'teal' : 'red'} />
                  {r.kind === 'offer' && <Tag label="Offer" tone="amber" />}
                  {r.email && <Tag label="Email too" />}
                </View>
                <Text style={s.rowMeta}>
                  {scheduleSummary(r)} · {audienceSummary(r.audience)}
                  {r.lastRunOn ? ` · last sent ${r.lastRunOn}` : ''}
                </Text>
              </View>
              <Pressable onPress={() => setEditing(r)} accessibilityRole="button" accessibilityLabel={`Edit ${r.name}`} style={({ pressed }) => [s.btnGhost, styles.editBtn, pressed && { opacity: 0.7 }]}>
                <Text style={[s.btnGhostText, { color: TEAL }]}>Edit</Text>
              </Pressable>
            </View>
            <Columns stacked={stacked} gap={12}>
              {LANGS.map((lang) => (
                <View key={lang} style={[styles.preview, sent.includes(lang) && styles.previewSent]}>
                  <View style={styles.titleRow}>
                    <Text style={styles.langName}>{LANG_NAME[lang]}</Text>
                    {sent.includes(lang) && <Tag label="Sent" tone="teal" />}
                  </View>
                  <Text style={styles.previewTitle} numberOfLines={1}>
                    {r[lang].title}
                  </Text>
                  <Text style={styles.previewBody} numberOfLines={2}>
                    {r[lang].body}
                  </Text>
                </View>
              ))}
            </Columns>
          </View>
        ))
      )}
      {editing && (
        <Editor
          item={editing === 'new' ? null : editing}
          stacked={stacked}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            onChanged();
          }}
        />
      )}
    </View>
  );
}

function Editor({ item, stacked, onClose, onSaved }: { item: RecurringMessage | null; stacked: boolean; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(item?.name ?? '');
  const [texts, setTexts] = useState<Record<Lang, Copy>>({ si: item?.si ?? { title: '', body: '' }, en: item?.en ?? { title: '', body: '' } });
  const [frequency, setFrequency] = useState<Frequency>(item?.frequency ?? 'daily');
  const [weekday, setWeekday] = useState<number | null>(item?.weekday ?? null);
  const [monthDay, setMonthDay] = useState(item?.monthDay ? String(item.monthDay) : '1');
  const [hour, setHour] = useState(item?.hour ?? 18);
  const [who, setWho] = useState<RecurringWho>(item?.audience.kind ?? 'active');
  const [days, setDays] = useState(item && item.audience.kind !== 'all' ? String(item.audience.days) : '14');
  const [plan, setPlan] = useState<PlanFilter>(item?.audience.plan ?? 'all');
  const [link, setLink] = useState(item?.link ?? '/dashboard');
  const [kind, setKind] = useState<'news' | 'offer'>(item?.kind ?? 'news');
  const [enabled, setEnabled] = useState(item?.enabled ?? true);
  const [email, setEmail] = useState(item?.email ?? false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const set = (lang: Lang, field: keyof Copy) => (v: string) => setTexts((t) => ({ ...t, [lang]: { ...t[lang], [field]: v } }));

  const save = async () => {
    const problem = recurringProblem({ name, si: texts.si, en: texts.en, frequency, weekday, monthDay });
    if (problem) return setError(problem);
    const audience = buildAudience({ who, plan, days, phone: '' });
    if (typeof audience === 'string') return setError(audience);
    const trim = (t: Copy) => ({ title: t.title.trim(), body: t.body.trim() });
    const body: RecurringBody = {
      name: name.trim(),
      si: trim(texts.si),
      en: trim(texts.en),
      link: link || undefined,
      kind,
      audience: audience as RecurringBody['audience'],
      frequency,
      hour,
      weekday: frequency === 'weekly' ? weekday : null,
      monthDay: frequency === 'monthly' ? Number(monthDay) : null,
      email,
      enabled,
    };
    setBusy(true);
    setError('');
    try {
      if (item) await notificationsAdminApi.updateRecurring(item.id, body);
      else await notificationsAdminApi.createRecurring(body);
      onSaved();
    } catch (e: any) {
      setError(e?.message || 'Could not save.');
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!item) return;
    const ok = await mayaAlert.confirm({
      title: 'Delete this automatic message?',
      message: `“${item.name}” stops. What it already sent stays in Sent.`,
      confirmText: 'Delete',
      cancelText: 'Cancel',
      type: 'warning',
      isDestructive: true,
    });
    if (!ok) return;
    setBusy(true);
    try {
      await notificationsAdminApi.deleteRecurring(item.id);
      onSaved();
    } catch (e: any) {
      setError(e?.message || 'Could not delete.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <AdminModal visible onClose={onClose} title={item ? 'Edit automatic message' : 'Add automatic message'} sub="Write it once in Sinhala and English, then choose when it goes and who gets it.">
      <Field label="Name" hint="Only you see this.">
        <TextInput style={[s.input, { maxWidth: 360 }]} value={name} onChangeText={setName} maxLength={60} placeholder="Sunday evening practice" placeholderTextColor="#94a3b8" />
      </Field>

      <Columns stacked={stacked}>
        {LANGS.map((lang) => (
          <View key={lang} style={styles.langBox}>
            <Text style={styles.langTitle}>{LANG_NAME[lang]}</Text>
            <Field label="Title" aside={<Text style={s.fieldHint}>{texts[lang].title.length}/80</Text>}>
              <TextInput style={s.input} value={texts[lang].title} onChangeText={set(lang, 'title')} maxLength={80} />
            </Field>
            <Field label="Message" aside={<Text style={s.fieldHint}>{texts[lang].body.length}/200</Text>}>
              <TextInput style={[s.input, s.multi]} value={texts[lang].body} onChangeText={set(lang, 'body')} maxLength={200} multiline />
            </Field>
          </View>
        ))}
      </Columns>

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>When</Text>
        <Segmented options={FREQUENCIES} value={frequency} onChange={setFrequency} />
        {frequency === 'weekly' && (
          <Field label="Day">
            <Chips options={WEEKDAYS.map((d, i) => ({ value: String(i), label: d.slice(0, 3) }))} value={weekday === null ? '' : String(weekday)} onChange={(v) => setWeekday(Number(v))} />
          </Field>
        )}
        {frequency === 'monthly' && (
          <Field label="Day of the month" hint="1 to 28, so every month has it.">
            <TextInput style={[s.input, { maxWidth: 100 }]} value={monthDay} onChangeText={setMonthDay} keyboardType="number-pad" maxLength={2} />
          </Field>
        )}
        <Field label="Time (Colombo)" hint="8 AM to 8 PM: pushes at night would only wait until morning.">
          <Chips options={HOURS.map((h) => ({ value: String(h), label: hourLabel(h) }))} value={String(hour)} onChange={(v) => setHour(Number(v))} />
        </Field>
        <Text style={styles.summary}>{scheduleSummary({ frequency, hour, weekday, monthDay: Number(monthDay) || 1 })}</Text>
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Who gets it</Text>
        <Chips options={WHO} value={who} onChange={setWho} />
        {who !== 'all' && (
          <Field label={who === 'active' ? 'Chatted in the last … days' : 'No chat for … days or more'} hint="Checked again every time it goes.">
            <TextInput style={[s.input, s.short]} value={days} onChangeText={setDays} keyboardType="number-pad" />
          </Field>
        )}
        <Field label="Plan">
          <Chips options={PLANS} value={plan} onChange={setPlan} />
        </Field>
      </View>

      <Columns stacked={stacked}>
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
      </Columns>

      <Field label="Email" hint={email ? `From ${EMAIL_FROM[kind]}, in English when there is an English text. Only to learners with an email address who haven’t turned these emails off; at most 2 such emails a week each.` : 'Off: in the app and by push only.'}>
        <Toggle on={email} onPress={() => setEmail(!email)} label="Also send by email" />
      </Field>

      <Toggle on={enabled} onPress={() => setEnabled(!enabled)} label={enabled ? 'On: goes out on its schedule' : 'Off: kept, but not sent'} />

      {!!error && <Text style={s.inlineError}>{error}</Text>}
      <View style={s.actions}>
        {item && (
          <Pressable onPress={remove} disabled={busy} style={({ pressed }) => [s.btnGhost, { marginRight: 'auto', borderColor: '#fecaca' }, pressed && { opacity: 0.7 }]}>
            <Text style={[s.btnGhostText, { color: '#b91c1c' }]}>Delete</Text>
          </Pressable>
        )}
        <Pressable onPress={onClose} disabled={busy} style={({ pressed }) => [s.btnGhost, pressed && { opacity: 0.7 }]}>
          <Text style={s.btnGhostText}>Cancel</Text>
        </Pressable>
        <Pressable onPress={save} disabled={busy} style={({ pressed }) => [s.btnPrimary, busy && { opacity: 0.6 }, pressed && { opacity: 0.85 }]}>
          {busy ? <ActivityIndicator size="small" color="#fff" /> : <Text style={s.btnPrimaryText}>{item ? 'Save' : 'Add'}</Text>}
        </Pressable>
      </View>
    </AdminModal>
  );
}

const styles = StyleSheet.create({
  addBtn: { flexDirection: 'row', gap: 6 },
  item: { borderWidth: 1, borderColor: '#e2e8f0', borderRadius: 12, padding: 14, gap: 12 },
  head: { flexDirection: 'row', alignItems: 'flex-start', flexWrap: 'wrap', gap: 12 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  editBtn: { height: 34, paddingHorizontal: 14 },
  preview: { backgroundColor: '#f8fafc', borderRadius: 10, padding: 12, gap: 4 },
  previewSent: { backgroundColor: '#f0fdfa' },
  previewTitle: { ...fontStyle('inter', 'semiBold'), fontSize: 13.5, color: '#0f172a' },
  previewBody: { ...fontStyle('inter', 'regular'), fontSize: 13, color: '#475569', lineHeight: 18 },
  langName: { ...fontStyle('inter', 'semiBold'), fontSize: 12, color: '#64748b' },
  langBox: { borderRadius: 12, borderWidth: 1, borderColor: '#e2e8f0', padding: 14, gap: 12 },
  langTitle: { ...fontStyle('inter', 'bold'), fontSize: 13.5, color: '#0f172a' },
  section: { backgroundColor: '#f8fafc', borderRadius: 12, borderWidth: 1, borderColor: '#e2e8f0', padding: 16, gap: 14 },
  sectionTitle: { ...fontStyle('inter', 'bold'), fontSize: 14, color: '#0f172a' },
  summary: { ...fontStyle('inter', 'semiBold'), fontSize: 13, color: '#0f766e' },
});
