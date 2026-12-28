import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Feather from '@expo/vector-icons/Feather';
import { fontStyle } from '@/theme/fonts';
import { useBreakpoint } from '@/hooks/useBreakpoint';
import { AdminSidebar } from '@/components/admin/AdminSidebar';
import { AdminTopBar } from '@/components/admin/AdminTopBar';
import { SettingsCard } from '@/components/admin/notifications/SettingsCard';
import { SendMessageModal } from '@/components/admin/notifications/SendMessageModal';
import { RecurringMessagesCard } from '@/components/admin/notifications/RecurringMessagesCard';
import { AutoMessagesCard } from '@/components/admin/notifications/AutoMessagesCard';
import { SystemMessagesCard } from '@/components/admin/notifications/SystemMessagesCard';
import { CardHeader, Segmented, TEAL, TEAL_DARK, Tag, adminStyles as s } from '@/components/admin/notifications/shared';
import { mayaAlert } from '@/components/ui/alert-modal';
import { notificationsAdminApi } from '@/services/admin/notifications-admin-api';
import { LANG_NAME, SYSTEM_MESSAGES, audienceSummary, emailLine, progressLine, textCounts, type AdminTextItem, type LanguageMode, type RecurringMessage, type SendHistoryItem } from '@/services/admin/notifications-admin';

const ROUTE = '/admin/notifications';

type Tab = 'auto' | 'system' | 'sent';

const colomboTime = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', { timeZone: 'Asia/Colombo', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

interface Data {
  killSwitch: boolean;
  languageMode: LanguageMode;
  texts: AdminTextItem[];
  recurring: RecurringMessage[];
  history: SendHistoryItem[];
}

const loadAll = async (): Promise<Data> => {
  const [o, texts, recurring, history] = await Promise.all([
    notificationsAdminApi.overview(),
    notificationsAdminApi.texts(),
    notificationsAdminApi.recurring(),
    notificationsAdminApi.history(),
  ]);
  return { killSwitch: o.killSwitch, languageMode: o.languageMode, texts, recurring, history };
};

export default function AdminNotificationsScreen() {
  const { isPhone, isDesktop } = useBreakpoint();
  const [sidebarOpen, setSidebarOpen] = useState(!isPhone);
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<Tab>('auto');
  const [sending, setSending] = useState(false);
  // Side-by-side columns need the room of a desktop with the sidebar open, or a tablet without it.
  const stacked = isPhone || (!isDesktop && sidebarOpen);

  const reload = useCallback(async () => {
    try {
      setData(await loadAll());
      setError('');
    } catch (e: any) {
      setError(e?.message || 'Could not load notifications.');
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    loadAll()
      .then((d) => !cancelled && setData(d))
      .catch((e: any) => !cancelled && setError(e?.message || 'Could not load notifications.'));
    return () => {
      cancelled = true;
    };
  }, []);

  const counts = data ? textCounts(data.texts) : null;

  return (
    <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
      <View style={styles.mainLayout}>
        <AdminSidebar activeRoute={ROUTE} isOpen={sidebarOpen} onClose={() => setSidebarOpen(false)} />
        <View style={styles.contentArea}>
          <AdminTopBar
            title="Notifications"
            subtitle="Choose the language, edit the messages Maya sends by itself, and send your own."
            badgeText={data ? (data.killSwitch ? 'Paused' : 'On') : undefined}
            sidebarOpen={sidebarOpen}
            onToggleSidebar={() => setSidebarOpen(!sidebarOpen)}
            rightElement={
              <View style={styles.topActions}>
                <Pressable onPress={reload} accessibilityRole="button" accessibilityLabel="Reload" style={({ pressed }) => [styles.refreshBtn, pressed && { opacity: 0.8 }]}>
                  <Feather name="refresh-cw" size={14} color={TEAL} />
                  {!isPhone && <Text style={styles.refreshBtnText}>Reload</Text>}
                </Pressable>
                <Pressable onPress={() => setSending(true)} accessibilityRole="button" style={({ pressed }) => [styles.sendBtn, pressed && { opacity: 0.85 }]}>
                  <Feather name="send" size={14} color="#fff" />
                  <Text style={styles.sendBtnText}>{isPhone ? 'Send' : 'Send message'}</Text>
                </Pressable>
              </View>
            }
          />
          <ScrollView style={{ flex: 1 }} contentContainerStyle={[styles.body, isPhone && styles.bodyPhone]}>
            {!!error && (
              <View style={styles.errorBanner}>
                <Feather name="alert-circle" size={16} color="#dc2626" />
                <Text style={styles.errorBannerText}>{error}</Text>
              </View>
            )}
            {!data || !counts ? (
              !error && (
                <View style={{ paddingVertical: 60, alignItems: 'center' }}>
                  <ActivityIndicator size="large" color={TEAL} />
                </View>
              )
            ) : (
              <>
                <View style={styles.stats}>
                  <Stat label="Automatic messages" value={counts.total} icon="layers" />
                  <Stat label="Yours, on a schedule" value={data.recurring.length} icon="calendar" muted={data.recurring.length === 0} />
                  <Stat label="System messages" value={SYSTEM_MESSAGES.length} icon="lock" />
                  <Stat label="On" value={counts.on} icon="check-circle" />
                  <Stat label="Edited" value={counts.edited} icon="edit-3" />
                  <Stat label="Turned off" value={counts.off} icon="slash" muted={counts.off === 0} />
                  <Stat label="Language" value={data.languageMode === 'country' ? 'By country' : LANG_NAME[data.languageMode]} icon="globe" />
                </View>

                <SettingsCard killSwitch={data.killSwitch} languageMode={data.languageMode} stacked={isPhone} onChanged={reload} />

                <Segmented
                  options={[
                    { value: 'auto' as const, label: 'Automatic messages', count: counts.total + data.recurring.length },
                    { value: 'system' as const, label: 'System messages', count: SYSTEM_MESSAGES.length },
                    { value: 'sent' as const, label: 'Sent', count: data.history.length },
                  ]}
                  value={tab}
                  onChange={setTab}
                />

                {tab === 'auto' && (
                  <>
                    <RecurringMessagesCard items={data.recurring} languageMode={data.languageMode} stacked={stacked} onChanged={reload} />
                    <AutoMessagesCard items={data.texts} languageMode={data.languageMode} stacked={stacked} onChanged={reload} />
                  </>
                )}
                {tab === 'system' && <SystemMessagesCard />}
                {tab === 'sent' && <SentCard history={data.history} recurring={data.recurring} onChanged={reload} />}
                <SendMessageModal
                  visible={sending}
                  stacked={stacked}
                  onClose={() => setSending(false)}
                  onSent={async () => {
                    setSending(false);
                    await reload();
                    setTab('sent');
                  }}
                />
              </>
            )}
          </ScrollView>
        </View>
      </View>
    </SafeAreaView>
  );
}

function Stat({ label, value, icon, muted }: { label: string; value: number | string; icon: React.ComponentProps<typeof Feather>['name']; muted?: boolean }) {
  return (
    <View style={styles.stat}>
      <View style={styles.statIcon}>
        <Feather name={icon} size={15} color={muted ? '#94a3b8' : TEAL_DARK} />
      </View>
      <View style={{ gap: 2, flexShrink: 1 }}>
        <Text style={[styles.statValue, muted && { color: '#94a3b8' }]}>{value}</Text>
        <Text style={styles.statLabel}>{label}</Text>
      </View>
    </View>
  );
}

function SentCard({ history, recurring, onChanged }: { history: SendHistoryItem[]; recurring: RecurringMessage[]; onChanged: () => void }) {
  const names = new Map(recurring.map((r) => [r.id, r.name]));
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const handleDelete = async (h: SendHistoryItem) => {
    const title = (h.si ?? h.en)?.title || 'this message';
    const ok = await mayaAlert.confirm({
      title: 'Delete sent message?',
      message: `Remove “${title}” from Sent messages?`,
      confirmText: 'Delete',
      cancelText: 'Cancel',
      type: 'warning',
      isDestructive: true,
    });
    if (!ok) return;
    setDeletingId(h.id);
    try {
      await notificationsAdminApi.deleteSent(h.id);
      onChanged();
    } catch (e: any) {
      await mayaAlert.error(e?.message || 'Could not delete sent message.', 'Delete Failed');
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <View style={s.card}>
      <CardHeader
        title="Sent messages"
        sub="The last 20. Learners are reached a batch at a time, so a big send shows “waiting” for a little while; while sending is paused it waits. Pushes and opens grow as learners get them."
      />
      {history.length === 0 ? (
        <Text style={s.empty}>Nothing sent yet. Messages you send show here with how many learners they reached.</Text>
      ) : (
        history.map((h) => {
          const text = h.si ?? h.en;
          const isDeleting = deletingId === h.id;
          return (
            <View key={h.id} style={styles.sent}>
              <View style={styles.sentHead}>
                <Text style={[s.rowTitle, { flexShrink: 1 }]}>{text?.title}</Text>
                <Tag label={h.kind === 'offer' ? 'Offer' : 'News'} tone={h.kind === 'offer' ? 'amber' : 'neutral'} />
                {h.recurringId !== undefined && h.recurringId !== null && <Tag label={`Automatic: ${names.get(h.recurringId) ?? 'deleted'}`} tone="teal" />}
                {h.en && <Tag label="Sinhala and English" />}
                {h.email && <Tag label="Email too" />}
                <Pressable
                  onPress={() => handleDelete(h)}
                  disabled={isDeleting}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel={`Delete ${text?.title || 'sent message'}`}
                  style={({ pressed }) => [styles.deleteSentBtn, pressed && { opacity: 0.7 }, isDeleting && { opacity: 0.5 }]}
                >
                  {isDeleting ? (
                    <ActivityIndicator size="small" color="#dc2626" />
                  ) : (
                    <Feather name="trash-2" size={14} color="#dc2626" />
                  )}
                </Pressable>
              </View>
              <Text style={[s.rowMeta, { color: '#334155' }]}>{text?.body}</Text>
              <Text style={s.rowMeta}>
                {colomboTime(h.createdAt)} · {audienceSummary(h.audience)}
                {h.link ? ` · opens ${h.link}` : ''}
              </Text>
              <Text style={[s.rowMeta, { color: TEAL_DARK }]}>
                {progressLine(h)} · {h.pushed} pushes delivered · {h.opened} opened
              </Text>
              {h.emails ? <Text style={[s.rowMeta, { color: TEAL_DARK }]}>{emailLine(h.emails)}</Text> : null}
            </View>
          );
        })
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F8FAFC' },
  mainLayout: { flex: 1, flexDirection: 'row' },
  contentArea: { flex: 1, backgroundColor: '#F8FAFC' },
  body: { padding: 28, maxWidth: 1120, alignSelf: 'center', width: '100%', gap: 20 },
  bodyPhone: { padding: 14, gap: 14 },
  refreshBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 36, paddingHorizontal: 12, borderRadius: 10, borderWidth: 1, borderColor: '#99f6e4', backgroundColor: '#f0fdfa' },
  topActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  sendBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 36, paddingHorizontal: 14, borderRadius: 10, backgroundColor: TEAL },
  sendBtnText: { ...fontStyle('inter', 'bold'), fontSize: 13, color: '#fff' },
  refreshBtnText: { ...fontStyle('inter', 'semiBold'), fontSize: 13, color: TEAL },
  errorBanner: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 12, borderRadius: 12, backgroundColor: '#fef2f2', borderWidth: 1, borderColor: '#fecaca' },
  errorBannerText: { flex: 1, ...fontStyle('inter', 'medium'), fontSize: 13, color: '#b91c1c' },
  stats: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  stat: { flexGrow: 1, flexBasis: 150, flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: '#e2e8f0', paddingVertical: 14, paddingHorizontal: 16 },
  statIcon: { width: 32, height: 32, borderRadius: 10, backgroundColor: '#f0fdfa', alignItems: 'center', justifyContent: 'center' },
  statValue: { ...fontStyle('inter', 'bold'), fontSize: 18, color: '#0f172a' },
  statLabel: { ...fontStyle('inter', 'regular'), fontSize: 12, color: '#64748b' },
  sent: { borderWidth: 1, borderColor: '#e2e8f0', borderRadius: 12, padding: 14, gap: 4 },
  sentHead: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 2 },
  deleteSentBtn: { marginLeft: 'auto', width: 30, height: 30, borderRadius: 8, backgroundColor: '#fef2f2', borderWidth: 1, borderColor: '#fecaca', alignItems: 'center', justifyContent: 'center' },
});
