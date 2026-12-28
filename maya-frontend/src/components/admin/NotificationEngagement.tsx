import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import Svg, { Rect } from 'react-native-svg';
import { fontStyle } from '@/theme/fonts';
import { notificationsAdminApi } from '@/services/admin/notifications-admin-api';
import {
  CHANNEL_NAME,
  holdoutComparison,
  MIN_SENDS,
  pct,
  rankMessages,
  type Engagement,
  type EngagementPeriod,
  type RankedMessage,
} from '@/services/admin/notification-engagement';

/** Analytics › Notifications: who opened a notification, and who went on to practise. */

const C = {
  card: '#ffffff',
  border: '#e6eaf0',
  text: '#0f172a',
  muted: '#64748b',
  faint: '#94a3b8',
  soft: '#f1f5f9',
  sent: '#cbd5e1',
  opened: '#0d9488',
  practised: '#7c3aed',
  green: '#16a34a',
  red: '#ef4444',
};

const PERIODS: { key: EngagementPeriod; label: string }[] = [
  { key: 7, label: '7 days' },
  { key: 30, label: '30 days' },
  { key: 90, label: '90 days' },
];

const KIND_TAG: Record<RankedMessage['kind'], { label: string; bg: string; fg: string }> = {
  automatic: { label: 'Automatic', bg: '#e0f2fe', fg: '#0369a1' },
  scheduled: { label: 'Yours, on a schedule', bg: '#ede9fe', fg: '#6d28d9' },
  yours: { label: 'Yours', bg: '#fef3c7', fg: '#92400e' },
};

const fmt = (n: number) => n.toLocaleString('en-US');

export function NotificationEngagement() {
  const [days, setDays] = useState<EngagementPeriod>(30);
  const [data, setData] = useState<Engagement | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    notificationsAdminApi
      .engagement(days)
      .then((d) => {
        if (!live) return;
        setData(d);
        setError(null);
      })
      .catch((e: any) => live && setError(e?.message || 'Could not load notification engagement.'))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [days, attempt]);

  const reload = (d: EngagementPeriod) => {
    setLoading(true);
    setError(null);
    if (d === days) setAttempt((n) => n + 1);
    else setDays(d);
  };

  const ranked = useMemo(() => (data ? rankMessages(data.byMessage) : []), [data]);
  const holdout = data ? holdoutComparison(data.holdout) : null;
  const t = data?.totals;

  return (
    <View>
      <View style={s.head}>
        <View style={{ flexShrink: 1 }}>
          <Text style={s.title}>Notification engagement</Text>
          <Text style={s.sub}>
            Push and in-app messages to real learners. Receipts and other messages that always go are left out. Opened means a push was tapped or an
            in-app message was read.
          </Text>
        </View>
        <View style={s.headRight}>
          {loading ? <ActivityIndicator size="small" color={C.opened} /> : null}
          <View style={s.segment}>
            {PERIODS.map((p) => {
              const active = p.key === days;
              return (
                <Pressable key={p.key} onPress={() => reload(p.key)} style={[s.segmentItem, active && s.segmentItemActive]}>
                  <Text style={[s.segmentText, active && s.segmentTextActive]}>{p.label}</Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      </View>

      {error ? (
        <View style={s.errorBanner}>
          <Feather name="alert-triangle" size={16} color={C.red} />
          <Text style={s.errorText}>{error}</Text>
          <Pressable onPress={() => reload(days)} style={s.retryBtn}>
            <Text style={s.retryText}>Retry</Text>
          </Pressable>
        </View>
      ) : null}

      {data && t ? (
        <View style={loading ? { opacity: 0.6 } : undefined}>
          {t.sent === 0 ? (
            <View style={[s.card, s.empty]}>
              <Feather name="bell-off" size={22} color={C.faint} />
              <Text style={s.emptyText}>No notifications reached real learners in the last {data.days} days.</Text>
            </View>
          ) : (
            <>
              <View style={s.kpiGrid}>
                <Kpi icon="send" tint="#475569" label="Learners reached" value={fmt(t.learnersReached)} footer={`${fmt(t.sent)} notifications delivered`} />
                <Kpi
                  icon="mouse-pointer"
                  tint={C.opened}
                  label="Learners who opened"
                  value={fmt(t.learnersOpened)}
                  footer={`${fmt(t.opened)} opens · ${pct(t.opened, t.sent)}% of notifications`}
                />
                <Kpi
                  icon="mic"
                  tint={C.practised}
                  label="Started a conversation after opening"
                  value={fmt(t.learnersPractised)}
                  footer={`Within 24 hours of opening · ${pct(t.learnersPractised, t.learnersOpened)}% of learners who opened`}
                />
                <Kpi
                  icon="activity"
                  tint={holdout && holdout.points < 0 ? C.red : C.green}
                  label="Effect on practice"
                  value={holdout ? `${holdout.points >= 0 ? '+' : ''}${holdout.points} pts` : 'Not yet'}
                  footer={
                    holdout
                      ? `${holdout.withPct}% of messages were followed by a conversation within 24h, against ${holdout.withoutPct}% when the message was held back`
                      : `Shows once ${MIN_SENDS} learners have been held back from a message (10% are, at random).`
                  }
                />
              </View>

              <View style={s.grid}>
                <View style={[s.card, s.gridItem]}>
                  <CardTitle title="From notification to conversation" subtitle="Learners at each step" />
                  <Funnel
                    steps={[
                      { label: 'Reached', value: t.learnersReached, color: '#94a3b8' },
                      { label: 'Opened', value: t.learnersOpened, color: C.opened },
                      { label: 'Started a conversation', value: t.learnersPractised, color: C.practised },
                    ]}
                  />
                </View>
                <View style={[s.card, s.gridItem]}>
                  <CardTitle title="By channel" subtitle="Notifications, not learners" />
                  {data.byChannel.map((c) => (
                    <View key={c.channel} style={s.channelRow}>
                      <Text style={s.channelName}>{CHANNEL_NAME[c.channel] ?? c.channel}</Text>
                      <Stat label="Delivered" value={fmt(c.sent)} />
                      <Stat label="Opened" value={`${fmt(c.opened)} (${pct(c.opened, c.sent)}%)`} color={C.opened} />
                      <Stat label="Conversation" value={`${fmt(c.practised)} (${pct(c.practised, c.sent)}%)`} color={C.practised} />
                    </View>
                  ))}
                </View>
              </View>

              <View style={[s.card, { marginBottom: 16 }]}>
                <CardTitle title="Day by day" subtitle="Tap a day for its numbers" />
                <DailyChart daily={data.daily} />
              </View>

              <View style={[s.card, { marginBottom: 16 }]}>
                <CardTitle
                  title="Which messages work best"
                  subtitle={`Ranked by how often a message led to a conversation. Messages sent fewer than ${MIN_SENDS} times are at the bottom.`}
                />
                <MessageTable rows={ranked} />
              </View>
            </>
          )}
        </View>
      ) : null}
    </View>
  );
}

function CardTitle({ title, subtitle }: { title: string; subtitle?: string }) {
  return (
    <View style={{ marginBottom: 14 }}>
      <Text style={s.cardTitle}>{title}</Text>
      {subtitle ? <Text style={s.cardSubtitle}>{subtitle}</Text> : null}
    </View>
  );
}

function Kpi({ icon, tint, label, value, footer }: { icon: string; tint: string; label: string; value: string; footer: string }) {
  return (
    <View style={s.kpiCard}>
      <View style={s.kpiTop}>
        <View style={[s.kpiIcon, { backgroundColor: `${tint}18` }]}>
          <Feather name={icon as any} size={15} color={tint} />
        </View>
        <Text style={s.kpiLabel}>{label}</Text>
      </View>
      <Text style={s.kpiValue}>{value}</Text>
      <Text style={s.kpiFooter}>{footer}</Text>
    </View>
  );
}

function Stat({ label, value, color = C.text }: { label: string; value: string; color?: string }) {
  return (
    <View style={{ flex: 1, minWidth: 90 }}>
      <Text style={s.statLabel}>{label}</Text>
      <Text style={[s.statValue, { color }]}>{value}</Text>
    </View>
  );
}

function Funnel({ steps }: { steps: { label: string; value: number; color: string }[] }) {
  const top = Math.max(steps[0]?.value ?? 0, 1);
  return (
    <View style={{ gap: 14 }}>
      {steps.map((st, i) => {
        const prev = i > 0 ? steps[i - 1].value : null;
        return (
          <View key={st.label}>
            <View style={s.funnelLabelRow}>
              <Text style={s.funnelLabel}>{st.label}</Text>
              <Text style={s.funnelValue}>
                {fmt(st.value)}
                {prev !== null ? <Text style={s.funnelPct}>  {pct(st.value, prev)}% of the step before</Text> : null}
              </Text>
            </View>
            <View style={s.funnelTrack}>
              <View style={[s.funnelBar, { width: `${Math.max((st.value / top) * 100, st.value ? 2 : 0)}%`, backgroundColor: st.color }]} />
            </View>
          </View>
        );
      })}
    </View>
  );
}

function DailyChart({ daily }: { daily: Engagement['daily'] }) {
  const [width, setWidth] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);
  const height = 170;
  const max = Math.max(...daily.map((d) => d.sent), 1);
  const slot = daily.length ? width / daily.length : 0;
  const bar = Math.max(Math.min(slot * 0.7, 26), 2);
  const y = (v: number) => height - (v / max) * (height - 8);
  const sel = picked !== null ? daily[picked] : null;
  const labelEvery = Math.ceil(daily.length / 7);

  return (
    <View>
      <View style={s.legendRow}>
        <Legend color={C.sent} label="Delivered" />
        <Legend color={C.opened} label="Opened" />
        <Legend color={C.practised} label="Started a conversation" />
      </View>
      <View onLayout={(e) => setWidth(e.nativeEvent.layout.width)} style={{ height }}>
        {width > 0 ? (
          <Svg width={width} height={height}>
            {daily.map((d, i) => {
              const x = i * slot + (slot - bar) / 2;
              const dim = picked !== null && picked !== i ? 0.35 : 1;
              return [
                <Rect key={`s${i}`} x={x} y={y(d.sent)} width={bar} height={height - y(d.sent)} rx={3} fill={C.sent} opacity={dim} />,
                <Rect key={`o${i}`} x={x} y={y(d.opened)} width={bar} height={height - y(d.opened)} rx={3} fill={C.opened} opacity={dim} />,
                <Rect key={`p${i}`} x={x} y={y(d.practised)} width={bar} height={height - y(d.practised)} rx={3} fill={C.practised} opacity={dim} />,
              ];
            })}
          </Svg>
        ) : null}
        {/* Tap areas over the bars (SVG shapes take no taps on web). */}
        <View style={[StyleSheet.absoluteFill, { flexDirection: 'row' }]}>
          {daily.map((d, i) => (
            <Pressable
              key={d.day}
              style={{ flex: 1, height: '100%' }}
              onPress={() => setPicked(picked === i ? null : i)}
              {...({ onHoverIn: () => setPicked(i), onHoverOut: () => setPicked(null) } as any)}
            />
          ))}
        </View>
      </View>
      <View style={s.axisRow}>
        {daily.map((d, i) => (
          <Text key={d.day} style={[s.axisLabel, { width: slot }]} numberOfLines={1}>
            {i % labelEvery === 0 ? shortDay(d.day) : ''}
          </Text>
        ))}
      </View>
      <Text style={s.pickedText}>
        {sel
          ? `${shortDay(sel.day)}: ${fmt(sel.sent)} delivered, ${fmt(sel.opened)} opened, ${fmt(sel.practised)} led to a conversation`
          : 'Each bar sits inside the one behind it: opened is part of delivered, and conversations are part of opened.'}
      </Text>
    </View>
  );
}

function Legend({ color, label }: { color: string; label: string }) {
  return (
    <View style={s.legendItem}>
      <View style={[s.legendDot, { backgroundColor: color }]} />
      <Text style={s.legendText}>{label}</Text>
    </View>
  );
}

function MessageTable({ rows }: { rows: RankedMessage[] }) {
  if (!rows.length) return <Text style={s.cardSubtitle}>No messages in this period.</Text>;
  return (
    <View>
      <View style={[s.row, s.rowHead]}>
        <Text style={[s.th, { flex: 2.4 }]}>Message</Text>
        <Text style={[s.th, s.numText]}>Delivered</Text>
        <Text style={[s.th, s.numText]}>Opened</Text>
        <Text style={[s.th, s.numText]}>Conversation</Text>
      </View>
      {rows.map((r, i) => {
        const tag = KIND_TAG[r.kind];
        return (
          <View key={r.key} style={[s.row, r.fewSends && { opacity: 0.55 }]}>
            <View style={{ flex: 2.4, gap: 4, paddingRight: 8 }}>
              <Text style={s.msgLabel} numberOfLines={2}>
                {r.fewSends ? '' : `${i + 1}. `}
                {r.label}
              </Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                <View style={[s.tag, { backgroundColor: tag.bg }]}>
                  <Text style={[s.tagText, { color: tag.fg }]}>{tag.label}</Text>
                </View>
                {r.fewSends ? (
                  <View style={[s.tag, { backgroundColor: C.soft }]}>
                    <Text style={[s.tagText, { color: C.muted }]}>Too few sends to judge</Text>
                  </View>
                ) : null}
              </View>
            </View>
            <View style={s.numCol}>
              <Text style={s.cell}>{fmt(r.sent)}</Text>
              <Text style={s.cellSub}>{fmt(r.learnersReached)} learners</Text>
            </View>
            <View style={s.numCol}>
              <Text style={[s.cell, { color: C.opened }]}>{r.openRate}%</Text>
              <Text style={s.cellSub}>{fmt(r.learnersOpened)} learners</Text>
            </View>
            <View style={s.numCol}>
              <Text style={[s.cell, { color: C.practised }]}>{r.practiseRate}%</Text>
              <Text style={s.cellSub}>{fmt(r.learnersPractised)} learners</Text>
            </View>
          </View>
        );
      })}
    </View>
  );
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function shortDay(day: string): string {
  const [, m, d] = day.split('-').map(Number);
  return `${d} ${MONTHS[(m || 1) - 1]}`;
}

const shadow = Platform.select({
  web: { boxShadow: '0 1px 2px rgba(15,23,42,0.04)' } as any,
  default: { shadowColor: '#0f172a', shadowOpacity: 0.04, shadowRadius: 2, shadowOffset: { width: 0, height: 1 }, elevation: 1 },
});

const s = StyleSheet.create({
  head: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, marginBottom: 16 },
  headRight: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  title: { ...fontStyle('outfit', 'bold'), fontSize: 18, color: C.text },
  sub: { ...fontStyle('inter', 'regular'), fontSize: 12.5, lineHeight: 18, color: C.muted, marginTop: 3, maxWidth: 640 },

  segment: { flexDirection: 'row', backgroundColor: C.soft, borderRadius: 8, padding: 2 },
  segmentItem: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 6 },
  segmentItemActive: { backgroundColor: '#fff', ...shadow },
  segmentText: { ...fontStyle('inter', 'medium'), fontSize: 12, color: C.muted },
  segmentTextActive: { ...fontStyle('inter', 'semiBold'), color: C.text },

  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#fef2f2',
    borderWidth: 1,
    borderColor: '#fecaca',
    borderRadius: 10,
    padding: 12,
    marginBottom: 16,
  },
  errorText: { flex: 1, ...fontStyle('inter', 'medium'), fontSize: 13, color: '#991b1b' },
  retryBtn: { backgroundColor: C.red, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 6 },
  retryText: { ...fontStyle('inter', 'semiBold'), fontSize: 12, color: '#fff' },

  card: { backgroundColor: C.card, borderRadius: 14, padding: 20, borderWidth: 1, borderColor: C.border, ...shadow },
  cardTitle: { ...fontStyle('outfit', 'bold'), fontSize: 16, color: C.text },
  cardSubtitle: { ...fontStyle('inter', 'regular'), fontSize: 12, lineHeight: 17, color: C.muted, marginTop: 2 },
  empty: { alignItems: 'center', gap: 10, paddingVertical: 36 },
  emptyText: { ...fontStyle('inter', 'medium'), fontSize: 13, color: C.muted, textAlign: 'center' },

  kpiGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 14, marginBottom: 16 },
  kpiCard: { flexGrow: 1, flexBasis: 220, minWidth: 200, backgroundColor: C.card, borderRadius: 14, padding: 18, borderWidth: 1, borderColor: C.border, ...shadow },
  kpiTop: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  kpiIcon: { width: 30, height: 30, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  kpiLabel: { ...fontStyle('inter', 'semiBold'), fontSize: 12, color: C.muted, flexShrink: 1 },
  kpiValue: { ...fontStyle('outfit', 'bold'), fontSize: 28, color: C.text, marginTop: 12 },
  kpiFooter: { ...fontStyle('inter', 'regular'), fontSize: 12, lineHeight: 17, color: C.muted, marginTop: 6 },

  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 16, marginBottom: 16 },
  gridItem: { flexGrow: 1, flexBasis: 380, minWidth: 0 },

  funnelLabelRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap', gap: 6, marginBottom: 6 },
  funnelLabel: { ...fontStyle('inter', 'semiBold'), fontSize: 13, color: C.text },
  funnelValue: { ...fontStyle('outfit', 'bold'), fontSize: 15, color: C.text },
  funnelPct: { ...fontStyle('inter', 'regular'), fontSize: 12, color: C.muted },
  funnelTrack: { height: 12, borderRadius: 6, backgroundColor: C.soft, overflow: 'hidden' },
  funnelBar: { height: 12, borderRadius: 6 },

  channelRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10, paddingVertical: 12, borderTopWidth: 1, borderTopColor: C.soft },
  channelName: { ...fontStyle('inter', 'semiBold'), fontSize: 13, color: C.text, width: 90 },
  statLabel: { ...fontStyle('inter', 'regular'), fontSize: 11, color: C.faint },
  statValue: { ...fontStyle('inter', 'semiBold'), fontSize: 13, marginTop: 2 },

  legendRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 14, marginBottom: 12 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  legendDot: { width: 10, height: 10, borderRadius: 3 },
  legendText: { ...fontStyle('inter', 'medium'), fontSize: 12, color: C.muted },
  axisRow: { flexDirection: 'row', marginTop: 6 },
  axisLabel: { ...fontStyle('inter', 'regular'), fontSize: 10.5, color: C.faint, textAlign: 'center' },
  pickedText: { ...fontStyle('inter', 'regular'), fontSize: 12, color: C.muted, marginTop: 10 },

  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12, borderTopWidth: 1, borderTopColor: C.soft },
  rowHead: { borderTopWidth: 0, paddingTop: 0, paddingBottom: 8 },
  th: { ...fontStyle('inter', 'semiBold'), fontSize: 11.5, color: C.faint },
  numText: { flex: 1, textAlign: 'right' },
  numCol: { flex: 1, alignItems: 'flex-end' },
  msgLabel: { ...fontStyle('inter', 'semiBold'), fontSize: 13, color: C.text },
  tag: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: 999 },
  tagText: { ...fontStyle('inter', 'semiBold'), fontSize: 10.5 },
  cell: { ...fontStyle('inter', 'semiBold'), fontSize: 13.5, color: C.text },
  cellSub: { ...fontStyle('inter', 'regular'), fontSize: 11, color: C.faint, marginTop: 2 },
});
