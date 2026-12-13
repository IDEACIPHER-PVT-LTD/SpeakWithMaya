import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import { fontStyle } from '@/theme/fonts';
import { useBreakpoint } from '@/hooks/useBreakpoint';
import { AdminSidebar } from '@/components/admin/AdminSidebar';
import { AdminTopBar } from '@/components/admin/AdminTopBar';
import { mayaAlert } from '@/components/ui/alert-modal';
import { SendMessageCard } from '@/components/admin/notifications/SendMessageCard';
import { AutoMessagesCard } from '@/components/admin/notifications/AutoMessagesCard';
import { adminStyles as s } from '@/components/admin/notifications/shared';
import { notificationsAdminApi } from '@/services/admin/notifications-admin-api';
import { audienceSummary, progressLine, type AdminTextItem, type SendHistoryItem } from '@/services/admin/notifications-admin';

const ROUTE = '/admin/notifications';

const colomboTime = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', { timeZone: 'Asia/Colombo', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

interface Data {
  killSwitch: boolean;
  texts: AdminTextItem[];
  history: SendHistoryItem[];
}

const loadAll = async (): Promise<Data> => {
  const [o, texts, history] = await Promise.all([notificationsAdminApi.overview(), notificationsAdminApi.texts(), notificationsAdminApi.history()]);
  return { killSwitch: o.killSwitch, texts, history };
};

export default function AdminNotificationsScreen() {
  const { isPhone } = useBreakpoint();
  const [sidebarOpen, setSidebarOpen] = useState(!isPhone);
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const [switching, setSwitching] = useState(false);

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

  const toggleKillSwitch = async () => {
    if (!data) return;
    const pausing = !data.killSwitch;
    const ok = await mayaAlert.confirm({
      title: pausing ? 'Pause all notifications?' : 'Resume notifications?',
      message: pausing
        ? 'Reminders, progress messages, offers and custom messages stop, in the app and as pushes, until you resume. Billing and account messages still go out.'
        : 'Automatic and custom messages go out again.',
      confirmText: pausing ? 'Pause' : 'Resume',
      cancelText: 'Cancel',
      type: 'warning',
      isDestructive: pausing,
    });
    if (!ok) return;
    setSwitching(true);
    try {
      await notificationsAdminApi.setKillSwitch(pausing);
      await reload();
    } catch (e: any) {
      await mayaAlert.error(e?.message || 'Could not change it.');
    } finally {
      setSwitching(false);
    }
  };

  return (
    <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
      <View style={styles.mainLayout}>
        <AdminSidebar activeRoute={ROUTE} isOpen={sidebarOpen} onClose={() => setSidebarOpen(false)} />
        <View style={styles.contentArea}>
          <AdminTopBar
            title="Notifications"
            subtitle="Send a message to learners, and edit the messages Maya sends by itself."
            badgeText={data ? (data.killSwitch ? 'Paused' : 'On') : undefined}
            sidebarOpen={sidebarOpen}
            onToggleSidebar={() => setSidebarOpen(!sidebarOpen)}
            rightElement={
              <Pressable onPress={reload} style={({ pressed }) => [styles.refreshBtn, pressed && { opacity: 0.8 }]}>
                <Feather name="refresh-cw" size={14} color="#0d9488" />
                <Text style={styles.refreshBtnText}>Reload</Text>
              </Pressable>
            }
          />
          <ScrollView style={{ flex: 1 }} contentContainerStyle={[styles.body, isPhone && { padding: 14 }]}>
            {!!error && (
              <View style={styles.errorBanner}>
                <Feather name="alert-circle" size={16} color="#dc2626" />
                <Text style={styles.errorBannerText}>{error}</Text>
              </View>
            )}
            {!data ? (
              !error && (
                <View style={{ paddingVertical: 60, alignItems: 'center' }}>
                  <ActivityIndicator size="large" color="#0d9488" />
                </View>
              )
            ) : (
              <>
                <View style={[s.card, styles.statusCard, data.killSwitch && styles.statusPaused]}>
                  <Feather name={data.killSwitch ? 'pause-circle' : 'bell'} size={22} color={data.killSwitch ? '#b91c1c' : '#0f766e'} />
                  <View style={{ flex: 1, minWidth: 200 }}>
                    <Text style={s.cardTitle}>{data.killSwitch ? 'Notifications are paused' : 'Notifications are on'}</Text>
                    <Text style={[s.cardSub, { marginBottom: 0 }]}>
                      {data.killSwitch
                        ? 'Only billing and account messages go out. Resume when the problem is fixed.'
                        : 'Pause stops every message except billing and account ones, for example after sending something by mistake.'}
                    </Text>
                  </View>
                  <Pressable
                    onPress={toggleKillSwitch}
                    disabled={switching}
                    style={({ pressed }) => [styles.switchBtn, data.killSwitch ? styles.resumeBtn : styles.pauseBtn, pressed && { opacity: 0.8 }]}
                  >
                    {switching ? (
                      <ActivityIndicator size="small" color={data.killSwitch ? '#fff' : '#b91c1c'} />
                    ) : (
                      <Text style={[styles.switchText, { color: data.killSwitch ? '#fff' : '#b91c1c' }]}>{data.killSwitch ? 'Resume' : 'Pause all'}</Text>
                    )}
                  </Pressable>
                </View>

                <SendMessageCard onSent={reload} />

                <View style={s.card}>
                  <View style={s.cardHeader}>
                    <Feather name="clock" size={18} color="#0f766e" />
                    <Text style={s.cardTitle}>Sent messages</Text>
                  </View>
                  <Text style={s.cardSub}>The last 20. Learners are reached a batch at a time, so a big send shows “waiting” for a little while; while notifications are paused it waits. Pushes and opens grow as learners get them; a push waits until 8 AM at night.</Text>
                  {data.history.length === 0 ? (
                    <Text style={s.empty}>Nothing sent yet.</Text>
                  ) : (
                    data.history.map((h) => (
                      <View key={h.id} style={s.row}>
                        <Text style={s.rowTitle}>{h.title}</Text>
                        <Text style={[s.rowMeta, { color: '#334155' }]}>{h.body}</Text>
                        <Text style={s.rowMeta}>
                          {colomboTime(h.createdAt)} · {h.kind === 'offer' ? 'Offer' : 'News'} · {audienceSummary(h.audience)}
                          {h.link ? ` · opens ${h.link}` : ''}
                        </Text>
                        <Text style={[s.rowMeta, { color: '#0f766e' }]}>
                          {progressLine(h)} · {h.pushed} pushes delivered · {h.opened} opened
                        </Text>
                      </View>
                    ))
                  )}
                </View>

                <AutoMessagesCard items={data.texts} onChanged={reload} />
              </>
            )}
          </ScrollView>
        </View>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F8FAFC' },
  mainLayout: { flex: 1, flexDirection: 'row' },
  contentArea: { flex: 1, backgroundColor: '#F8FAFC' },
  body: { padding: 24, maxWidth: 960, alignSelf: 'center', width: '100%', gap: 18 },
  refreshBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 8, borderWidth: 1, borderColor: '#99f6e4', backgroundColor: '#f0fdfa' },
  refreshBtnText: { ...fontStyle('inter', 'semiBold'), fontSize: 13, color: '#0d9488' },
  errorBanner: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 12, borderRadius: 10, backgroundColor: '#fef2f2', borderWidth: 1, borderColor: '#fecaca' },
  errorBannerText: { flex: 1, ...fontStyle('inter', 'medium'), fontSize: 13, color: '#b91c1c' },
  statusCard: { flexDirection: 'row', alignItems: 'center', gap: 14, flexWrap: 'wrap' },
  statusPaused: { backgroundColor: '#fef2f2', borderColor: '#fecaca' },
  switchBtn: { height: 40, minWidth: 110, paddingHorizontal: 16, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  pauseBtn: { borderWidth: 1, borderColor: '#fecaca', backgroundColor: '#fff' },
  resumeBtn: { backgroundColor: '#0d9488' },
  switchText: { ...fontStyle('inter', 'bold'), fontSize: 14 },
});
