import React, { useState } from 'react';
import { View, Text, StyleSheet, Modal, Pressable, TextInput, ActivityIndicator } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import { fontStyle } from '@/theme/fonts';

export const DEFAULT_COMPLAINT_REPLY =
  "Thanks for telling us. We've fixed this, please try a practice call again and let us know how it feels.";

const MAX_REPLY = 500;

/**
 * Admin: resolve a complaint with a reply. The learner sees the reply once in the app
 * (popup) and in Account, and with "send SMS" on also gets a short text telling them to look.
 * Mount it only while resolving (key it by complaint id) so each opening starts fresh.
 */
export function ResolveComplaintModal({
  visible,
  learnerName,
  complaintMessage,
  busy,
  onCancel,
  onSubmit,
}: {
  visible: boolean;
  learnerName: string;
  complaintMessage: string;
  busy: boolean;
  onCancel: () => void;
  onSubmit: (reply: string, sendSms: boolean) => void;
}) {
  const [reply, setReply] = useState(DEFAULT_COMPLAINT_REPLY);
  const [sendSms, setSendSms] = useState(true);

  const trimmed = reply.trim();
  const canSend = trimmed.length > 0 && trimmed.length <= MAX_REPLY && !busy;

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel}>
      <View style={s.overlay}>
        <View style={s.card}>
          <View style={s.head}>
            <Text style={s.title}>Resolve & notify</Text>
            <Pressable onPress={onCancel} hitSlop={8} accessibilityLabel="Close">
              <Feather name="x" size={18} color="#64748B" />
            </Pressable>
          </View>

          <Text style={s.label}>{learnerName || 'The learner'} wrote</Text>
          <Text style={s.quote} numberOfLines={4}>
            {complaintMessage}
          </Text>

          <Text style={s.label}>Your reply (shown in their app)</Text>
          <TextInput
            style={s.input}
            value={reply}
            onChangeText={setReply}
            multiline
            maxLength={MAX_REPLY}
            placeholder="Write a short reply"
            placeholderTextColor="#94A3B8"
          />
          <Text style={s.counter}>
            {trimmed.length}/{MAX_REPLY}
          </Text>

          <Pressable style={s.checkRow} onPress={() => setSendSms((v) => !v)} accessibilityRole="checkbox" accessibilityState={{ checked: sendSms }}>
            <View style={[s.box, sendSms && s.boxOn]}>{sendSms && <Feather name="check" size={12} color="#FFFFFF" />}</View>
            <View style={{ flex: 1 }}>
              <Text style={s.checkText}>Also send an SMS</Text>
              <Text style={s.checkHint}>“We fixed the issue you reported. Read our reply and try again: app.speakwithmaya.com”</Text>
            </View>
          </Pressable>

          <View style={s.foot}>
            <Pressable onPress={onCancel} style={[s.btn, s.cancel]}>
              <Text style={s.cancelText}>Cancel</Text>
            </Pressable>
            <Pressable onPress={() => canSend && onSubmit(trimmed, sendSms)} disabled={!canSend} style={[s.btn, s.send, !canSend && { opacity: 0.5 }]}>
              {busy ? <ActivityIndicator size="small" color="#FFFFFF" /> : <Text style={s.sendText}>Resolve & notify</Text>}
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(15,23,42,0.45)', alignItems: 'center', justifyContent: 'center', padding: 16 },
  card: { width: '100%', maxWidth: 480, backgroundColor: '#FFFFFF', borderRadius: 16, padding: 20 },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 },
  title: { ...fontStyle('inter', 'semiBold'), fontSize: 17, color: '#0F172A' },
  label: { ...fontStyle('inter', 'semiBold'), fontSize: 12.5, color: '#64748B', marginBottom: 6 },
  quote: {
    ...fontStyle('inter', 'regular'),
    fontSize: 13.5,
    lineHeight: 19,
    color: '#334155',
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    padding: 10,
    marginBottom: 14,
  },
  input: {
    ...fontStyle('inter', 'regular'),
    fontSize: 14,
    color: '#0F172A',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    minHeight: 96,
    padding: 10,
    textAlignVertical: 'top',
  },
  counter: { ...fontStyle('inter', 'regular'), fontSize: 11.5, color: '#94A3B8', textAlign: 'right', marginTop: 4, marginBottom: 10 },
  checkRow: { flexDirection: 'row', gap: 10, alignItems: 'flex-start', marginBottom: 18 },
  box: { width: 18, height: 18, borderRadius: 5, borderWidth: 1.5, borderColor: '#CBD5E1', alignItems: 'center', justifyContent: 'center', marginTop: 1 },
  boxOn: { backgroundColor: '#0D9488', borderColor: '#0D9488' },
  checkText: { ...fontStyle('inter', 'medium'), fontSize: 13.5, color: '#0F172A' },
  checkHint: { ...fontStyle('inter', 'regular'), fontSize: 12, color: '#64748B', marginTop: 2 },
  foot: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8 },
  btn: { height: 40, paddingHorizontal: 16, borderRadius: 10, alignItems: 'center', justifyContent: 'center', minWidth: 96 },
  cancel: { backgroundColor: '#F1F5F9' },
  cancelText: { ...fontStyle('inter', 'medium'), fontSize: 13.5, color: '#475569' },
  send: { backgroundColor: '#0D9488' },
  sendText: { ...fontStyle('inter', 'semiBold'), fontSize: 13.5, color: '#FFFFFF' },
});
