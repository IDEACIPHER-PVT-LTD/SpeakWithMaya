import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import { fontStyle } from '@/theme/fonts';
import { PlanModalFrame } from '@/components/premium/plan-modal-frame';
import { mayaAlert } from '@/components/ui/alert-modal';
import { listInvoices } from '@/services/payment/invoices-api';
import { invoiceRow, type InvoiceItem } from '@/services/payment/invoices';

/**
 * Account › Invoices: every card payment with its PDF invoice. Layout derived from the
 * Notifications settings sheet (no board); the download opens a 1-hour signed link.
 */
export function InvoicesModal({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const [items, setItems] = useState<InvoiceItem[] | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(() => {
    listInvoices()
      .then((list) => {
        setItems(list);
        setFailed(false);
      })
      .catch(() => setFailed(true));
  }, []);

  useEffect(() => {
    if (visible) load();
  }, [visible, load]);

  const retry = () => {
    setFailed(false);
    setItems(null);
    load();
  };

  const close = () => {
    // Links expire after an hour: the next open loads fresh ones.
    setItems(null);
    setFailed(false);
    onClose();
  };

  const download = (inv: InvoiceItem) => {
    Linking.openURL(inv.downloadUrl).catch(() => mayaAlert.toast('Could not open the invoice. Please try again.', 'error'));
  };

  return (
    <PlanModalFrame visible={visible} onClose={close} maxWidth={520}>
      <View style={styles.body}>
        <Text style={styles.title} accessibilityRole="header">
          Invoices
        </Text>
        <Text style={styles.intro}>Every card payment, with a PDF invoice you can download.</Text>

        {failed ? (
          <View style={styles.stateCard}>
            <Text style={styles.stateText}>Could not load your invoices.</Text>
            <Pressable onPress={retry} accessibilityRole="button" hitSlop={8}>
              <Text style={styles.retry}>Try again</Text>
            </Pressable>
          </View>
        ) : !items ? (
          <ActivityIndicator color="#0D4EFD" style={{ marginVertical: 32 }} />
        ) : items.length === 0 ? (
          <View style={styles.emptyCard}>
            <View style={styles.iconBox}>
              <Feather name="file-text" size={20} color="#0D4EFD" />
            </View>
            <Text style={styles.emptyTitle}>No invoices yet</Text>
            <Text style={styles.stateText}>When you pay for Premium, hint packs or extra talk time, your invoices show up here.</Text>
          </View>
        ) : (
          <ScrollView style={styles.list} contentContainerStyle={{ gap: 10 }}>
            {items.map((inv) => {
              const row = invoiceRow(inv);
              return (
                <View key={inv.invoiceNo} style={styles.rowCard}>
                  <View style={styles.iconBox}>
                    <Feather name="file-text" size={20} color="#0D4EFD" />
                  </View>
                  <View style={styles.rowText}>
                    <Text style={styles.rowTitle} numberOfLines={2}>
                      {row.title}
                    </Text>
                    <Text style={styles.rowMeta} numberOfLines={1}>
                      {row.meta}
                    </Text>
                    <Text style={styles.rowAmount}>{row.amount}</Text>
                  </View>
                  <Pressable
                    onPress={() => download(inv)}
                    accessibilityRole="button"
                    accessibilityLabel={`Download invoice ${inv.invoiceNo}`}
                    style={({ pressed }) => [styles.download, pressed && { opacity: 0.85 }]}
                  >
                    <Feather name="download" size={16} color="#0D4EFD" />
                    <Text style={styles.downloadText}>PDF</Text>
                  </Pressable>
                </View>
              );
            })}
          </ScrollView>
        )}

        <Text style={styles.footnote}>Invoices are also emailed to you after each payment.</Text>
      </View>
    </PlanModalFrame>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: 18, paddingTop: 26, paddingBottom: 22, gap: 12, backgroundColor: '#F8FAFC' },
  title: { ...fontStyle('outfit', 'bold'), fontSize: 22, color: '#0C1B33', paddingRight: 40 },
  intro: { ...fontStyle('inter', 'regular'), fontSize: 13.5, lineHeight: 19, color: '#475569', marginTop: -6 },
  list: { maxHeight: 420 },
  rowCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  iconBox: { width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: '#EFF6FF', marginRight: 12 },
  rowText: { flex: 1, marginRight: 10 },
  rowTitle: { ...fontStyle('outfit', 'bold'), fontSize: 15, color: '#0F172A' },
  rowMeta: { ...fontStyle('inter', 'regular'), fontSize: 12, color: '#64748B', marginTop: 2 },
  rowAmount: { ...fontStyle('inter', 'semiBold'), fontSize: 13.5, color: '#0F172A', marginTop: 4 },
  download: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 40,
    paddingHorizontal: 14,
    borderRadius: 12,
    backgroundColor: '#E6EDFF',
  },
  downloadText: { ...fontStyle('outfit', 'semiBold'), fontSize: 14, color: '#0D4EFD' },
  stateCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 16,
  },
  emptyCard: { alignItems: 'center', backgroundColor: '#FFFFFF', borderRadius: 18, borderWidth: 1, borderColor: '#E2E8F0', padding: 20, gap: 6 },
  emptyTitle: { ...fontStyle('outfit', 'bold'), fontSize: 16, color: '#0F172A', marginTop: 6 },
  stateText: { ...fontStyle('inter', 'regular'), fontSize: 13, lineHeight: 19, color: '#64748B', flexShrink: 1, textAlign: 'center' },
  retry: { ...fontStyle('inter', 'semiBold'), fontSize: 14, color: '#0D4EFD' },
  footnote: { ...fontStyle('inter', 'regular'), fontSize: 12, lineHeight: 17, color: '#64748B', marginHorizontal: 4 },
});
