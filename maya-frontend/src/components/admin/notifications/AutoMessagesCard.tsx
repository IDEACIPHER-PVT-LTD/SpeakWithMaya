import React, { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { fontStyle } from '@/theme/fonts';
import { mayaAlert } from '@/components/ui/alert-modal';
import { notificationsAdminApi } from '@/services/admin/notifications-admin-api';
import {
  LANG_NAME,
  languagesSent,
  textCounts,
  textStatus,
  unknownPlaceholders,
  type AdminTextItem,
  type Category,
  type Lang,
  type LanguageMode,
  type Text as Copy,
} from '@/services/admin/notifications-admin';
import { CardHeader, Columns, Field, Segmented, TEAL, Tag, Toggle, adminStyles as s } from './shared';

const GROUPS: { category: Category; label: string }[] = [
  { category: 'reminders', label: 'Reminders' },
  { category: 'progress', label: 'Progress' },
  { category: 'transactional', label: 'Billing and account' },
  { category: 'offers', label: 'Offers' },
];

const STATUS = {
  default: { label: 'Default', tone: 'neutral' },
  edited: { label: 'Edited', tone: 'teal' },
  off: { label: 'Off', tone: 'red' },
} as const;

const LANGS: Lang[] = ['si', 'en'];

/** The automatic messages: their text in both languages, and whether they go out at all. */
export function AutoMessagesCard({ items, languageMode, stacked, onChanged }: { items: AdminTextItem[]; languageMode: LanguageMode; stacked: boolean; onChanged: () => void }) {
  const [open, setOpen] = useState<string | null>(null);
  const [group, setGroup] = useState<Category | 'all'>('all');
  const counts = textCounts(items);
  const sent = languagesSent(languageMode);
  const shown = GROUPS.filter((g) => group === 'all' || g.category === group);

  return (
    <View style={s.card}>
      <CardHeader
        title="Automatic messages"
        sub="Messages Maya sends by itself, as a push and in the app. Words in braces, like {streak}, are filled in with the learner’s own numbers. Emails keep their own text. Billing and account messages can be edited but not turned off."
      />
      <Segmented
        options={[{ value: 'all' as const, label: 'All', count: counts.total }, ...GROUPS.map((g) => ({ value: g.category, label: g.label, count: counts.byCategory[g.category] }))]}
        value={group}
        onChange={setGroup}
      />
      {shown.map((g) => {
        const list = items.filter((i) => i.category === g.category);
        if (!list.length) return null;
        return (
          <View key={g.category} style={{ gap: 10 }}>
            {group === 'all' && <Text style={styles.group}>{g.label}</Text>}
            {list.map((item) =>
              open === item.key ? (
                <Editor
                  key={item.key}
                  item={item}
                  sent={sent}
                  stacked={stacked}
                  onClose={() => setOpen(null)}
                  onSaved={() => {
                    setOpen(null);
                    onChanged();
                  }}
                />
              ) : (
                <Row key={item.key} item={item} sent={sent} stacked={stacked} onEdit={() => setOpen(item.key)} />
              ),
            )}
          </View>
        );
      })}
    </View>
  );
}

function LangLabel({ lang, sent }: { lang: Lang; sent: Lang[] }) {
  return (
    <View style={styles.langLabel}>
      <Text style={styles.langName}>{LANG_NAME[lang]}</Text>
      {sent.includes(lang) && <Tag label="Sent" tone="teal" />}
    </View>
  );
}

function Row({ item, sent, stacked, onEdit }: { item: AdminTextItem; sent: Lang[]; stacked: boolean; onEdit: () => void }) {
  const status = textStatus(item);
  const st = STATUS[status];
  return (
    <View style={[styles.item, status === 'off' && { opacity: 0.65 }]}>
      <View style={styles.itemHead}>
        <View style={{ flex: 1, minWidth: 180, gap: 2 }}>
          <View style={styles.titleRow}>
            <Text style={s.rowTitle}>{item.label}</Text>
            <Tag label={st.label} tone={st.tone} />
          </View>
          <Text style={s.rowMeta}>{item.when}</Text>
        </View>
        <Pressable onPress={onEdit} accessibilityRole="button" accessibilityLabel={`Edit ${item.label}`} style={({ pressed }) => [s.btnGhost, styles.editBtn, pressed && { opacity: 0.7 }]}>
          <Text style={[s.btnGhostText, { color: TEAL }]}>Edit</Text>
        </Pressable>
      </View>
      <Columns stacked={stacked} gap={12}>
        {LANGS.map((lang) => {
          const t = item.override?.[lang] ?? item.defaults[lang];
          return (
            <View key={lang} style={[styles.preview, sent.includes(lang) && styles.previewSent]}>
              <LangLabel lang={lang} sent={sent} />
              <Text style={styles.previewTitle} numberOfLines={1}>
                {t.title}
              </Text>
              <Text style={styles.previewBody} numberOfLines={2}>
                {t.body}
              </Text>
            </View>
          );
        })}
      </Columns>
    </View>
  );
}

/** English counts: {daysText} is "1 day" or "3 days", so the word always matches the number. */
const countedHint = (placeholders: string[]) => {
  const words = placeholders.filter((p) => p.endsWith('Text')).map((p) => `{${p}}`);
  return words.length ? `Use ${words.join(', ')} for a number with its word ("1 day", "3 days").` : undefined;
};

const same = (a: Copy, b: Copy) => a.title.trim() === b.title && a.body.trim() === b.body;

function Editor({ item, sent, stacked, onClose, onSaved }: { item: AdminTextItem; sent: Lang[]; stacked: boolean; onClose: () => void; onSaved: () => void }) {
  const [enabled, setEnabled] = useState(item.override?.enabled ?? true);
  const [texts, setTexts] = useState<Record<Lang, Copy>>({
    si: item.override?.si ?? item.defaults.si,
    en: item.override?.en ?? item.defaults.en,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const set = (lang: Lang, field: keyof Copy) => (v: string) => setTexts((t) => ({ ...t, [lang]: { ...t[lang], [field]: v } }));

  const save = async () => {
    for (const lang of LANGS) {
      const t = texts[lang];
      if (!t.title.trim() || !t.body.trim()) return setError(`Write a ${LANG_NAME[lang]} title and message.`);
      const bad = unknownPlaceholders(`${t.title} ${t.body}`, item.placeholders);
      if (bad.length) return setError(`${bad.map((p) => `{${p}}`).join(', ')} can’t be filled in for this message.`);
    }
    // A language left as the code text is not saved, so later changes to the code still reach it.
    const edit = (lang: Lang) => (same(texts[lang], item.defaults[lang]) ? null : { title: texts[lang].title.trim(), body: texts[lang].body.trim() });
    setBusy(true);
    setError('');
    try {
      await notificationsAdminApi.saveText(item.key, { enabled, si: edit('si'), en: edit('en') });
      onSaved();
    } catch (e: any) {
      setError(e?.message || 'Could not save.');
    } finally {
      setBusy(false);
    }
  };

  const reset = async () => {
    const ok = await mayaAlert.confirm({
      title: 'Go back to the default?',
      message: `“${item.label}” will use the text in the app again, in both languages, and be turned on.`,
      confirmText: 'Use default',
      cancelText: 'Cancel',
      type: 'warning',
    });
    if (!ok) return;
    setBusy(true);
    try {
      await notificationsAdminApi.resetText(item.key);
      onSaved();
    } catch (e: any) {
      setError(e?.message || 'Could not reset.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={[styles.item, styles.editing]}>
      <View style={{ gap: 2 }}>
        <Text style={s.rowTitle}>{item.label}</Text>
        <Text style={s.rowMeta}>{item.when}</Text>
      </View>
      <Toggle
        on={enabled}
        disabled={!item.canTurnOff}
        onPress={() => setEnabled(!enabled)}
        label={item.canTurnOff ? (enabled ? 'Sent to learners' : 'Turned off: learners don’t get it') : 'Always sent (billing and account)'}
      />
      {item.placeholders.length > 0 && (
        <View style={styles.placeholders}>
          <Text style={s.rowMeta}>Can use</Text>
          {item.placeholders.map((p) => (
            <Tag key={p} label={`{${p}}`} />
          ))}
        </View>
      )}
      <Columns stacked={stacked}>
        {LANGS.map((lang) => (
          <View key={lang} style={styles.langBox}>
            <LangLabel lang={lang} sent={sent} />
            <Field label="Title" aside={<Text style={s.fieldHint}>{texts[lang].title.length}/80</Text>}>
              <TextInput style={s.input} value={texts[lang].title} onChangeText={set(lang, 'title')} maxLength={80} />
            </Field>
            <Field label="Message" aside={<Text style={s.fieldHint}>{texts[lang].body.length}/240</Text>} hint={lang === 'en' ? countedHint(item.placeholders) : undefined}>
              <TextInput style={[s.input, s.multi]} value={texts[lang].body} onChangeText={set(lang, 'body')} maxLength={240} multiline />
            </Field>
          </View>
        ))}
      </Columns>
      {!!error && <Text style={s.inlineError}>{error}</Text>}
      <View style={s.actions}>
        {item.override && (
          <Pressable onPress={reset} disabled={busy} style={({ pressed }) => [s.btnGhost, { marginRight: 'auto', borderColor: '#fecaca' }, pressed && { opacity: 0.7 }]}>
            <Text style={[s.btnGhostText, { color: '#b91c1c' }]}>Use default</Text>
          </Pressable>
        )}
        <Pressable onPress={onClose} disabled={busy} style={({ pressed }) => [s.btnGhost, pressed && { opacity: 0.7 }]}>
          <Text style={s.btnGhostText}>Cancel</Text>
        </Pressable>
        <Pressable onPress={save} disabled={busy} style={({ pressed }) => [s.btnPrimary, busy && { opacity: 0.6 }, pressed && { opacity: 0.85 }]}>
          {busy ? <ActivityIndicator size="small" color="#fff" /> : <Text style={s.btnPrimaryText}>Save</Text>}
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  group: { ...fontStyle('inter', 'semiBold'), fontSize: 12.5, color: '#64748b', marginTop: 4 },
  item: { borderWidth: 1, borderColor: '#e2e8f0', borderRadius: 12, padding: 14, gap: 12 },
  editing: { borderColor: '#99f6e4', backgroundColor: '#f0fdfa', gap: 14 },
  itemHead: { flexDirection: 'row', alignItems: 'flex-start', flexWrap: 'wrap', gap: 12 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  editBtn: { height: 34, paddingHorizontal: 14 },
  preview: { backgroundColor: '#f8fafc', borderRadius: 10, padding: 12, gap: 4 },
  previewSent: { backgroundColor: '#f0fdfa' },
  previewTitle: { ...fontStyle('inter', 'semiBold'), fontSize: 13.5, color: '#0f172a' },
  previewBody: { ...fontStyle('inter', 'regular'), fontSize: 13, color: '#475569', lineHeight: 18 },
  langLabel: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  langName: { ...fontStyle('inter', 'semiBold'), fontSize: 12, color: '#64748b' },
  langBox: { backgroundColor: '#fff', borderRadius: 12, borderWidth: 1, borderColor: '#e2e8f0', padding: 14, gap: 12 },
  placeholders: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 },
});
