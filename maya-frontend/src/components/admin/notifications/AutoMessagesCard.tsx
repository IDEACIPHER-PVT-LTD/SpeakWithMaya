import React, { useState } from 'react';
import { ActivityIndicator, Pressable, Text, TextInput, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { mayaAlert } from '@/components/ui/alert-modal';
import { notificationsAdminApi } from '@/services/admin/notifications-admin-api';
import { textStatus, unknownPlaceholders, type AdminTextItem, type Category, type Lang, type Text as Copy } from '@/services/admin/notifications-admin';
import { Field, Toggle, adminStyles as s } from './shared';

const GROUPS: { category: Category; label: string }[] = [
  { category: 'progress', label: 'Progress' },
  { category: 'reminders', label: 'Reminders' },
  { category: 'transactional', label: 'Billing and account' },
  { category: 'offers', label: 'Offers' },
];

const STATUS = {
  default: { label: 'Default', bg: '#f8fafc', border: '#e2e8f0', color: '#64748b' },
  edited: { label: 'Edited', bg: '#f0fdfa', border: '#99f6e4', color: '#0f766e' },
  off: { label: 'Off', bg: '#fef2f2', border: '#fecaca', color: '#b91c1c' },
} as const;

const LANG_NAME: Record<Lang, string> = { si: 'Sinhala', en: 'English' };

/** The automatic messages: their text (push and in-app) and whether they go out at all. */
export function AutoMessagesCard({ items, onChanged }: { items: AdminTextItem[]; onChanged: () => void }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <View style={s.card}>
      <View style={s.cardHeader}>
        <Feather name="edit-3" size={18} color="#0f766e" />
        <Text style={s.cardTitle}>Automatic messages</Text>
      </View>
      <Text style={s.cardSub}>
        The push and in-app text of messages Maya sends by itself. Words in braces, like {'{streak}'}, are filled in with the learner’s numbers. Emails keep their own
        text. Billing and account messages can be edited but not turned off.
      </Text>
      {GROUPS.map((g) => {
        const list = items.filter((i) => i.category === g.category);
        if (!list.length) return null;
        return (
          <View key={g.category}>
            <Text style={s.group}>{g.label}</Text>
            {list.map((item) =>
              open === item.key ? (
                <Editor
                  key={item.key}
                  item={item}
                  onClose={() => setOpen(null)}
                  onSaved={() => {
                    setOpen(null);
                    onChanged();
                  }}
                />
              ) : (
                <Row key={item.key} item={item} onEdit={() => setOpen(item.key)} />
              ),
            )}
          </View>
        );
      })}
    </View>
  );
}

function Row({ item, onEdit }: { item: AdminTextItem; onEdit: () => void }) {
  const st = STATUS[textStatus(item)];
  const shown = item.override?.si ?? item.defaults.si;
  return (
    <View style={[s.row, { flexDirection: 'row', gap: 12, alignItems: 'flex-start' }]}>
      <View style={{ flex: 1 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <Text style={s.rowTitle}>{item.label}</Text>
          <View style={[s.pill, { backgroundColor: st.bg, borderColor: st.border }]}>
            <Text style={[s.pillText, { color: st.color }]}>{st.label}</Text>
          </View>
        </View>
        <Text style={s.rowMeta}>{item.when}</Text>
        <Text style={[s.rowMeta, { color: '#334155' }]} numberOfLines={2}>
          {shown.title} · {shown.body}
        </Text>
      </View>
      <Pressable onPress={onEdit} accessibilityRole="button" accessibilityLabel={`Edit ${item.label}`} style={({ pressed }) => [s.btnGhost, { height: 34 }, pressed && { opacity: 0.7 }]}>
        <Text style={[s.btnGhostText, { color: '#0d9488' }]}>Edit</Text>
      </Pressable>
    </View>
  );
}

/** English counts: {daysText} is "1 day" or "3 days", so the word always matches the number. */
const countedHint = (placeholders: string[]) => {
  const words = placeholders.filter((p) => p.endsWith('Text')).map((p) => `{${p}}`);
  return words.length ? ` Use ${words.join(', ')} for a number with its word ("1 day", "3 days").` : '';
};

const same = (a: Copy, b: Copy | undefined) => !!b && a.title.trim() === b.title && a.body.trim() === b.body;

function Editor({ item, onClose, onSaved }: { item: AdminTextItem; onClose: () => void; onSaved: () => void }) {
  const [enabled, setEnabled] = useState(item.override?.enabled ?? true);
  const [texts, setTexts] = useState<Record<Lang, Copy>>({
    si: item.override?.si ?? item.defaults.si,
    en: item.override?.en ?? item.defaults.en ?? { title: '', body: '' },
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const set = (lang: Lang, field: keyof Copy) => (v: string) => setTexts((t) => ({ ...t, [lang]: { ...t[lang], [field]: v } }));

  const save = async () => {
    for (const lang of item.langs) {
      const t = texts[lang];
      if (!t.title.trim() || !t.body.trim()) return setError(`Write a ${LANG_NAME[lang]} title and message.`);
      const bad = unknownPlaceholders(`${t.title} ${t.body}`, item.placeholders);
      if (bad.length) return setError(`${bad.map((p) => `{${p}}`).join(', ')} can’t be filled in for this message.`);
    }
    // A language left as the code text is not saved, so later changes to the code still reach it.
    const edit = (lang: Lang) => (item.langs.includes(lang) && !same(texts[lang], item.defaults[lang]) ? { title: texts[lang].title.trim(), body: texts[lang].body.trim() } : null);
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
      message: `“${item.label}” will use the text in the app again and be turned on.`,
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
    <View style={[s.row, { backgroundColor: '#f0fdfa', borderRadius: 12, padding: 14, borderTopWidth: 0, marginVertical: 6 }]}>
      <Text style={s.rowTitle}>{item.label}</Text>
      <Text style={s.rowMeta}>{item.when}</Text>
      <Toggle
        on={enabled}
        disabled={!item.canTurnOff}
        onPress={() => setEnabled(!enabled)}
        label={item.canTurnOff ? (enabled ? 'Sent to learners' : 'Turned off: learners don’t get it') : 'Always sent (billing and account)'}
      />
      <Text style={s.rowMeta}>
        {item.placeholders.length ? `Can use: ${item.placeholders.map((p) => `{${p}}`).join('  ')}` : 'This message has no numbers to fill in.'}
      </Text>
      {item.langs.map((lang) => (
        <View key={lang}>
          <View style={s.formGrid}>
            <Field label={`${LANG_NAME[lang]} title`} hint={`${texts[lang].title.length}/80`}>
              <TextInput style={s.input} value={texts[lang].title} onChangeText={set(lang, 'title')} maxLength={80} />
            </Field>
          </View>
          <View style={s.formGrid}>
            <Field
              label={`${LANG_NAME[lang]} message`}
              hint={`${texts[lang].body.length}/240${lang === 'en' ? ` · Push only, for learners whose first language is English or Tamil.${countedHint(item.placeholders)}` : ''}`}
            >
              <TextInput style={[s.input, s.multi]} value={texts[lang].body} onChangeText={set(lang, 'body')} maxLength={240} multiline />
            </Field>
          </View>
        </View>
      ))}
      {!!error && <Text style={s.inlineError}>{error}</Text>}
      <View style={s.actions}>
        {item.override && (
          <Pressable onPress={reset} disabled={busy} style={({ pressed }) => [s.btnGhost, { marginRight: 'auto' }, pressed && { opacity: 0.7 }]}>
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
