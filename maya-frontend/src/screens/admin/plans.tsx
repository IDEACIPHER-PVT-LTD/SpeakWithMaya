import React, { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Pressable,
  TextInput,
  ActivityIndicator,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Feather from '@expo/vector-icons/Feather';
import { fontStyle } from '@/theme/fonts';
import { useBreakpoint } from '@/hooks/useBreakpoint';
import { AdminSidebar } from '@/components/admin/AdminSidebar';
import { AdminTopBar } from '@/components/admin/AdminTopBar';
import { mayaAlert } from '@/components/ui/alert-modal';
import {
  billingApi,
  formatLkr,
  type AdminBillingCatalog,
  type HintPack,
} from '@/services/payment/billing-api';

type PremiumForm = { name: string; priceLkr: string; introPriceLkr: string; introMonths: string; hintsPerPeriod: string };
type PackForm = { id: string; name: string; hints: string; priceLkr: string; sortOrder: string; active: boolean };

const EMPTY_PACK: PackForm = { id: '', name: '', hints: '', priceLkr: '', sortOrder: '0', active: true };
const PACK_ID_RE = /^[a-z0-9][a-z0-9-]{1,39}$/;

function toInt(v: string): number | null {
  const t = v.trim();
  if (!/^\d+$/.test(t)) return null;
  return Number(t);
}

function premiumToForm(p: AdminBillingCatalog['premium']): PremiumForm {
  return {
    name: p.name,
    priceLkr: String(p.priceLkr),
    introPriceLkr: String(p.introPriceLkr),
    introMonths: String(p.introMonths),
    hintsPerPeriod: String(p.hintsPerPeriod),
  };
}

function packToForm(p: HintPack): PackForm {
  return {
    id: p.id,
    name: p.name,
    hints: String(p.hints),
    priceLkr: String(p.priceLkr),
    sortOrder: String(p.sortOrder ?? 0),
    active: p.active !== false,
  };
}

/** Checks a pack form; returns the pack or an error message. */
function parsePack(f: PackForm, isNew: boolean): HintPack | string {
  if (isNew && !PACK_ID_RE.test(f.id.trim())) {
    return 'ID must be 2-40 lowercase letters, numbers or dashes (e.g. hints-300).';
  }
  if (!f.name.trim()) return 'Name is required.';
  const hints = toInt(f.hints);
  const price = toInt(f.priceLkr);
  const sort = toInt(f.sortOrder || '0');
  if (!hints || hints < 1) return 'Hints must be a whole number above 0.';
  if (!price || price < 1) return 'Price must be a whole number of LKR above 0.';
  if (sort === null) return 'Sort order must be a whole number.';
  return { id: f.id.trim(), name: f.name.trim(), hints, priceLkr: price, sortOrder: sort, active: f.active };
}

function describeAudit(a: AdminBillingCatalog['audit'][number]): string {
  const before = a.before || {};
  const after = a.after || {};
  if (a.action === 'delete') return `Deleted ${a.entity_id}`;
  if (a.action === 'create') return `Created ${a.entity_id}`;
  const keys = Array.from(new Set([...Object.keys(before), ...Object.keys(after)])).filter(
    (k) => !['updated_at', 'created_at'].includes(k) && JSON.stringify(before[k]) !== JSON.stringify(after[k]),
  );
  if (keys.length === 0) return `Saved ${a.entity_id} (no change)`;
  return `${a.entity_id}: ` + keys.map((k) => `${k} ${before[k] ?? '—'} → ${after[k] ?? '—'}`).join(', ');
}

export default function AdminPlansScreen() {
  const { isPhone } = useBreakpoint();
  const [sidebarOpen, setSidebarOpen] = useState(!isPhone);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [catalog, setCatalog] = useState<AdminBillingCatalog | null>(null);

  const [premiumForm, setPremiumForm] = useState<PremiumForm | null>(null);
  const [savingPremium, setSavingPremium] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null); // pack id, or 'new'
  const [packForm, setPackForm] = useState<PackForm>(EMPTY_PACK);
  const [packError, setPackError] = useState('');
  const [savingPack, setSavingPack] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await billingApi.adminGetCatalog();
      setCatalog(data);
      setPremiumForm(premiumToForm(data.premium));
    } catch (e: any) {
      setError(e?.message || 'Could not load plan settings.');
    } finally {
      setLoading(false);
    }
  }, []);

  // First load (the spinner is already on from the initial state)
  useEffect(() => {
    let cancelled = false;
    billingApi
      .adminGetCatalog()
      .then((data) => {
        if (cancelled) return;
        setCatalog(data);
        setPremiumForm(premiumToForm(data.premium));
      })
      .catch((e: any) => !cancelled && setError(e?.message || 'Could not load plan settings.'))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, []);

  // ── Premium ─────────────────────────────────────────────────────────────────
  const premiumDirty =
    !!catalog && !!premiumForm && JSON.stringify(premiumToForm(catalog.premium)) !== JSON.stringify(premiumForm);

  const savePremium = async () => {
    if (!catalog || !premiumForm) return;
    const price = toInt(premiumForm.priceLkr);
    const intro = toInt(premiumForm.introPriceLkr);
    const months = toInt(premiumForm.introMonths);
    const hints = toInt(premiumForm.hintsPerPeriod);
    if (!premiumForm.name.trim()) return mayaAlert.error('Plan name is required.', 'Check the form');
    if (!price || price < 1) return mayaAlert.error('Monthly price must be a whole number above 0.', 'Check the form');
    if (!intro || intro < 1) return mayaAlert.error('Intro price must be a whole number above 0.', 'Check the form');
    if (intro > price) return mayaAlert.error('The intro price cannot be higher than the monthly price.', 'Check the form');
    if (months === null || months > 24) return mayaAlert.error('Intro months must be 0 to 24.', 'Check the form');
    if (hints === null) return mayaAlert.error('Hints per month must be a whole number.', 'Check the form');

    const old = catalog.premium;
    const changes: string[] = [];
    if (price !== old.priceLkr)
      changes.push(`• Monthly price ${formatLkr(old.priceLkr)} → ${formatLkr(price)}. Every Premium subscriber is charged this at their next renewal.`);
    if (intro !== old.introPriceLkr)
      changes.push(`• Intro price ${formatLkr(old.introPriceLkr)} → ${formatLkr(intro)}. Applies to new buyers and to intro renewals still due.`);
    if (months !== old.introMonths)
      changes.push(`• Intro months ${old.introMonths} → ${months}. Applies to new buyers only.`);
    if (hints !== old.hintsPerPeriod)
      changes.push(`• Hints per month ${old.hintsPerPeriod} → ${hints}. Applies from each subscriber's next renewal.`);
    if (premiumForm.name.trim() !== old.name) changes.push(`• Name "${old.name}" → "${premiumForm.name.trim()}".`);

    const ok = await mayaAlert.confirm({
      title: 'Save Premium settings?',
      message: changes.length ? changes.join('\n') : 'No changes.',
      confirmText: 'Save',
      cancelText: 'Cancel',
      type: 'warning',
    });
    if (!ok) return;

    setSavingPremium(true);
    try {
      await billingApi.adminUpdatePremium({
        name: premiumForm.name.trim(),
        priceLkr: price,
        introPriceLkr: intro,
        introMonths: months,
        hintsPerPeriod: hints,
      });
      await load();
      await mayaAlert.success('Premium settings saved. The app shows them within a minute.', 'Saved');
    } catch (e: any) {
      await mayaAlert.error(e?.message || 'Could not save.', 'Save failed');
    } finally {
      setSavingPremium(false);
    }
  };

  // ── Hint packs ──────────────────────────────────────────────────────────────
  const startNewPack = () => {
    const nextSort = Math.max(0, ...(catalog?.hintPacks ?? []).map((p) => p.sortOrder ?? 0)) + 1;
    setEditingId('new');
    setPackForm({ ...EMPTY_PACK, sortOrder: String(nextSort) });
    setPackError('');
  };

  const startEditPack = (p: HintPack) => {
    setEditingId(p.id);
    setPackForm(packToForm(p));
    setPackError('');
  };

  const cancelPack = () => {
    setEditingId(null);
    setPackError('');
  };

  const savePack = async () => {
    const isNew = editingId === 'new';
    const parsed = parsePack(packForm, isNew);
    if (typeof parsed === 'string') {
      setPackError(parsed);
      return;
    }
    if (isNew && catalog?.hintPacks.some((p) => p.id === parsed.id)) {
      setPackError('A pack with this ID already exists.');
      return;
    }
    setSavingPack(true);
    setPackError('');
    try {
      if (isNew) await billingApi.adminCreateHintPack(parsed);
      else await billingApi.adminUpdateHintPack(editingId!, parsed);
      setEditingId(null);
      await load();
    } catch (e: any) {
      setPackError(e?.message || 'Could not save the pack.');
    } finally {
      setSavingPack(false);
    }
  };

  const toggleActive = async (p: HintPack) => {
    try {
      await billingApi.adminUpdateHintPack(p.id, { active: p.active === false });
      await load();
    } catch (e: any) {
      await mayaAlert.error(e?.message || 'Could not update the pack.', 'Update failed');
    }
  };

  const deletePack = async (p: HintPack) => {
    const ok = await mayaAlert.confirm({
      title: 'Delete hint pack?',
      message: `Delete "${p.name}" (${p.hints} hints for ${formatLkr(p.priceLkr)})? Learners who already bought it keep their hints. To stop selling it for a while, set it Hidden instead.`,
      confirmText: 'Delete',
      cancelText: 'Cancel',
      type: 'warning',
      isDestructive: true,
    });
    if (!ok) return;
    try {
      await billingApi.adminDeleteHintPack(p.id);
      if (editingId === p.id) setEditingId(null);
      await load();
    } catch (e: any) {
      await mayaAlert.error(e?.message || 'Could not delete the pack.', 'Delete failed');
    }
  };

  const packs = [...(catalog?.hintPacks ?? [])].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
  const savePct =
    premiumForm && toInt(premiumForm.priceLkr) && toInt(premiumForm.introPriceLkr)
      ? Math.round((1 - toInt(premiumForm.introPriceLkr)! / toInt(premiumForm.priceLkr)!) * 100)
      : null;

  const renderPackEditor = () => (
    <View style={styles.packEditor}>
      <View style={[styles.formGrid, isPhone && styles.formGridPhone]}>
        <Field label="ID" hint={editingId === 'new' ? 'Lowercase, e.g. hints-300. Cannot change later.' : 'Cannot be changed.'}>
          <TextInput
            style={[styles.input, editingId !== 'new' && styles.inputDisabled]}
            value={packForm.id}
            editable={editingId === 'new'}
            autoCapitalize="none"
            onChangeText={(v) => setPackForm({ ...packForm, id: v.toLowerCase() })}
            placeholder="hints-300"
          />
        </Field>
        <Field label="Name">
          <TextInput style={styles.input} value={packForm.name} onChangeText={(v) => setPackForm({ ...packForm, name: v })} placeholder="Mega Pack" />
        </Field>
        <Field label="Hints">
          <TextInput style={styles.input} value={packForm.hints} keyboardType="number-pad" onChangeText={(v) => setPackForm({ ...packForm, hints: v })} placeholder="300" />
        </Field>
        <Field label="Price (LKR)">
          <TextInput style={styles.input} value={packForm.priceLkr} keyboardType="number-pad" onChangeText={(v) => setPackForm({ ...packForm, priceLkr: v })} placeholder="2500" />
        </Field>
        <Field label="Sort order" hint="Lower shows first.">
          <TextInput style={styles.input} value={packForm.sortOrder} keyboardType="number-pad" onChangeText={(v) => setPackForm({ ...packForm, sortOrder: v })} />
        </Field>
        <Field label="On sale">
          <Pressable onPress={() => setPackForm({ ...packForm, active: !packForm.active })} style={styles.toggleRow}>
            <View style={[styles.toggle, packForm.active && styles.toggleOn]}>
              <View style={[styles.toggleKnob, packForm.active && styles.toggleKnobOn]} />
            </View>
            <Text style={styles.toggleText}>{packForm.active ? 'Visible to learners' : 'Hidden'}</Text>
          </Pressable>
        </Field>
      </View>
      {!!packError && <Text style={styles.inlineError}>{packError}</Text>}
      <View style={styles.editorActions}>
        <Pressable onPress={cancelPack} style={({ pressed }) => [styles.btnGhost, pressed && { opacity: 0.7 }]}>
          <Text style={styles.btnGhostText}>Cancel</Text>
        </Pressable>
        <Pressable onPress={savePack} disabled={savingPack} style={({ pressed }) => [styles.btnPrimary, pressed && { opacity: 0.85 }]}>
          {savingPack ? <ActivityIndicator size="small" color="#fff" /> : <Text style={styles.btnPrimaryText}>{editingId === 'new' ? 'Create pack' : 'Save pack'}</Text>}
        </Pressable>
      </View>
    </View>
  );

  return (
    <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
      <View style={styles.mainLayout}>
        <AdminSidebar activeRoute="/admin/plans" isOpen={sidebarOpen} onClose={() => setSidebarOpen(false)} />
        <View style={styles.contentArea}>
          <AdminTopBar
            title="Plans & Hints"
            subtitle="Premium price, first-time offer, monthly hints and the hint packs learners can buy."
            badgeText={catalog ? `Premium ${formatLkr(catalog.premium.priceLkr)} / mo` : undefined}
            sidebarOpen={sidebarOpen}
            onToggleSidebar={() => setSidebarOpen(!sidebarOpen)}
            rightElement={
              <Pressable onPress={load} style={({ pressed }) => [styles.refreshBtn, pressed && { opacity: 0.8 }]}>
                <Feather name="refresh-cw" size={14} color="#0d9488" />
                <Text style={styles.refreshBtnText}>Reload</Text>
              </Pressable>
            }
          />

          <ScrollView style={styles.scrollBody} contentContainerStyle={[styles.scrollBodyContent, isPhone && { padding: 14 }]}>
            {loading && !catalog ? (
              <View style={styles.loadingBox}>
                <ActivityIndicator size="large" color="#0d9488" />
              </View>
            ) : error && !catalog ? (
              <View style={styles.errorBanner}>
                <Feather name="alert-circle" size={16} color="#dc2626" />
                <Text style={styles.errorBannerText}>{error}</Text>
              </View>
            ) : catalog && premiumForm ? (
              <>
                {/* Premium */}
                <View style={styles.card}>
                  <View style={styles.cardHeader}>
                    <Feather name="award" size={18} color="#0f766e" />
                    <Text style={styles.cardTitle}>Premium plan</Text>
                  </View>
                  <Text style={styles.cardSub}>
                    Unlimited minutes for everyone on Premium. Starter stays free with daily minutes and 2 free hints per call.
                  </Text>
                  <View style={[styles.formGrid, isPhone && styles.formGridPhone]}>
                    <Field label="Plan name">
                      <TextInput style={styles.input} value={premiumForm.name} onChangeText={(v) => setPremiumForm({ ...premiumForm, name: v })} />
                    </Field>
                    <Field label="Monthly price (LKR)" hint="Charged every month after the intro months.">
                      <TextInput style={styles.input} value={premiumForm.priceLkr} keyboardType="number-pad" onChangeText={(v) => setPremiumForm({ ...premiumForm, priceLkr: v })} />
                    </Field>
                    <Field label="Intro price (LKR / month)" hint={savePct !== null && savePct > 0 ? `Shown as "Save ${savePct}%".` : 'First-time buyers only.'}>
                      <TextInput style={styles.input} value={premiumForm.introPriceLkr} keyboardType="number-pad" onChangeText={(v) => setPremiumForm({ ...premiumForm, introPriceLkr: v })} />
                    </Field>
                    <Field label="Intro months" hint="0 turns the offer off.">
                      <TextInput style={styles.input} value={premiumForm.introMonths} keyboardType="number-pad" onChangeText={(v) => setPremiumForm({ ...premiumForm, introMonths: v })} />
                    </Field>
                    <Field label="Hints per month" hint="Reset at each renewal; unused monthly hints do not carry over.">
                      <TextInput style={styles.input} value={premiumForm.hintsPerPeriod} keyboardType="number-pad" onChangeText={(v) => setPremiumForm({ ...premiumForm, hintsPerPeriod: v })} />
                    </Field>
                  </View>
                  <View style={styles.editorActions}>
                    {premiumDirty && (
                      <Pressable onPress={() => setPremiumForm(premiumToForm(catalog.premium))} style={({ pressed }) => [styles.btnGhost, pressed && { opacity: 0.7 }]}>
                        <Text style={styles.btnGhostText}>Undo changes</Text>
                      </Pressable>
                    )}
                    <Pressable
                      onPress={savePremium}
                      disabled={!premiumDirty || savingPremium}
                      style={({ pressed }) => [styles.btnPrimary, (!premiumDirty || savingPremium) && { opacity: 0.45 }, pressed && { opacity: 0.85 }]}
                    >
                      {savingPremium ? <ActivityIndicator size="small" color="#fff" /> : <Text style={styles.btnPrimaryText}>Save Premium</Text>}
                    </Pressable>
                  </View>
                </View>

                {/* Hint packs */}
                <View style={styles.card}>
                  <View style={[styles.cardHeader, { justifyContent: 'space-between' }]}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                      <Feather name="zap" size={18} color="#0f766e" />
                      <Text style={styles.cardTitle}>Hint packs</Text>
                    </View>
                    {editingId === null && (
                      <Pressable onPress={startNewPack} style={({ pressed }) => [styles.btnSmall, pressed && { opacity: 0.8 }]}>
                        <Feather name="plus" size={14} color="#fff" />
                        <Text style={styles.btnSmallText}>Add pack</Text>
                      </Pressable>
                    )}
                  </View>
                  <Text style={styles.cardSub}>
                    One-time purchases for Starter and Premium. Bought hints never expire and are used after the monthly hints.
                  </Text>

                  {editingId === 'new' && renderPackEditor()}

                  {packs.length === 0 && editingId !== 'new' ? (
                    <Text style={styles.empty}>No hint packs yet.</Text>
                  ) : (
                    packs.map((p) =>
                      editingId === p.id ? (
                        <View key={p.id}>{renderPackEditor()}</View>
                      ) : (
                        <View key={p.id} style={[styles.packRow, isPhone && styles.packRowPhone]}>
                          <View style={{ flex: 1, minWidth: 160 }}>
                            <Text style={styles.packName}>
                              {p.name} <Text style={styles.packId}>· {p.id}</Text>
                            </Text>
                            <Text style={styles.packMeta}>
                              {p.hints} hints · {formatLkr(p.priceLkr)} · LKR {(p.priceLkr / p.hints).toFixed(1)} per hint · order {p.sortOrder ?? 0}
                            </Text>
                          </View>
                          <View style={styles.packActions}>
                            <Pressable onPress={() => toggleActive(p)} style={[styles.statusPill, p.active === false ? styles.pillOff : styles.pillOn]}>
                              <Text style={[styles.statusPillText, { color: p.active === false ? '#64748b' : '#15803d' }]}>
                                {p.active === false ? 'Hidden' : 'On sale'}
                              </Text>
                            </Pressable>
                            <Pressable onPress={() => startEditPack(p)} disabled={editingId !== null} style={[styles.iconBtn, editingId !== null && { opacity: 0.4 }]} accessibilityLabel={`Edit ${p.name}`}>
                              <Feather name="edit-2" size={15} color="#334155" />
                            </Pressable>
                            <Pressable onPress={() => deletePack(p)} disabled={editingId !== null} style={[styles.iconBtn, editingId !== null && { opacity: 0.4 }]} accessibilityLabel={`Delete ${p.name}`}>
                              <Feather name="trash-2" size={15} color="#dc2626" />
                            </Pressable>
                          </View>
                        </View>
                      ),
                    )
                  )}
                </View>

                {/* Audit */}
                <View style={styles.card}>
                  <View style={styles.cardHeader}>
                    <Feather name="clock" size={18} color="#0f766e" />
                    <Text style={styles.cardTitle}>Recent changes</Text>
                  </View>
                  {catalog.audit.length === 0 ? (
                    <Text style={styles.empty}>No changes yet.</Text>
                  ) : (
                    catalog.audit.map((a) => (
                      <View key={a.id} style={styles.auditRow}>
                        <Text style={styles.auditWhen}>{new Date(a.changed_at).toLocaleString()}</Text>
                        <Text style={styles.auditText}>{describeAudit(a)}</Text>
                      </View>
                    ))
                  )}
                </View>
              </>
            ) : null}
          </ScrollView>
        </View>
      </View>
    </SafeAreaView>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>{label}</Text>
      {children}
      {!!hint && <Text style={styles.fieldHint}>{hint}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F8FAFC' },
  mainLayout: { flex: 1, flexDirection: 'row' },
  contentArea: { flex: 1, backgroundColor: '#F8FAFC' },
  scrollBody: { flex: 1 },
  scrollBodyContent: { padding: 24, maxWidth: 960, alignSelf: 'center', width: '100%', gap: 18 },
  refreshBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#99f6e4',
    backgroundColor: '#f0fdfa',
  },
  refreshBtnText: { ...fontStyle('inter', 'semiBold'), fontSize: 13, color: '#0d9488' },
  loadingBox: { paddingVertical: 60, alignItems: 'center' },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 12,
    borderRadius: 10,
    backgroundColor: '#fef2f2',
    borderWidth: 1,
    borderColor: '#fecaca',
  },
  errorBannerText: { flex: 1, ...fontStyle('inter', 'medium'), fontSize: 13, color: '#b91c1c' },
  card: { backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: '#e2e8f0', padding: 18 },
  cardHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 4 },
  cardTitle: { ...fontStyle('inter', 'bold'), fontSize: 16, color: '#0f172a' },
  cardSub: { ...fontStyle('inter', 'regular'), fontSize: 13, color: '#64748b', marginBottom: 14, lineHeight: 19 },
  formGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 14 },
  formGridPhone: { flexDirection: 'column' },
  field: { flexGrow: 1, flexBasis: 220, minWidth: 180 },
  fieldLabel: { ...fontStyle('inter', 'semiBold'), fontSize: 12.5, color: '#334155', marginBottom: 6 },
  fieldHint: { ...fontStyle('inter', 'regular'), fontSize: 11.5, color: '#94a3b8', marginTop: 4 },
  input: {
    height: 40,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 8,
    paddingHorizontal: 10,
    ...fontStyle('inter', 'regular'),
    fontSize: 14,
    color: '#0f172a',
    backgroundColor: '#fff',
  },
  inputDisabled: { backgroundColor: '#f1f5f9', color: '#64748b' },
  editorActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 10, marginTop: 16 },
  btnPrimary: {
    minWidth: 130,
    height: 40,
    paddingHorizontal: 16,
    borderRadius: 8,
    backgroundColor: '#0d9488',
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnPrimaryText: { ...fontStyle('inter', 'bold'), fontSize: 14, color: '#fff' },
  btnGhost: { height: 40, paddingHorizontal: 14, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  btnGhostText: { ...fontStyle('inter', 'semiBold'), fontSize: 14, color: '#475569' },
  btnSmall: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    height: 32,
    borderRadius: 8,
    backgroundColor: '#0d9488',
  },
  btnSmallText: { ...fontStyle('inter', 'semiBold'), fontSize: 13, color: '#fff' },
  packEditor: {
    borderWidth: 1,
    borderColor: '#99f6e4',
    backgroundColor: '#f0fdfa',
    borderRadius: 12,
    padding: 14,
    marginBottom: 10,
  },
  inlineError: { ...fontStyle('inter', 'medium'), fontSize: 13, color: '#dc2626', marginTop: 10 },
  packRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 12,
    borderTopWidth: 1,
    borderTopColor: '#f1f5f9',
  },
  packRowPhone: { flexWrap: 'wrap' },
  packName: { ...fontStyle('inter', 'semiBold'), fontSize: 14.5, color: '#0f172a' },
  packId: { ...fontStyle('inter', 'regular'), fontSize: 12.5, color: '#94a3b8' },
  packMeta: { ...fontStyle('inter', 'regular'), fontSize: 12.5, color: '#64748b', marginTop: 2 },
  packActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  statusPill: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, borderWidth: 1 },
  pillOn: { backgroundColor: '#f0fdf4', borderColor: '#bbf7d0' },
  pillOff: { backgroundColor: '#f8fafc', borderColor: '#e2e8f0' },
  statusPillText: { ...fontStyle('inter', 'semiBold'), fontSize: 12 },
  iconBtn: {
    width: 32,
    height: 32,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  toggleRow: { flexDirection: 'row', alignItems: 'center', gap: 10, height: 40 },
  toggle: { width: 40, height: 22, borderRadius: 11, backgroundColor: '#cbd5e1', padding: 2 },
  toggleOn: { backgroundColor: '#0d9488' },
  toggleKnob: { width: 18, height: 18, borderRadius: 9, backgroundColor: '#fff' },
  toggleKnobOn: { transform: [{ translateX: 18 }] },
  toggleText: { ...fontStyle('inter', 'medium'), fontSize: 13, color: '#334155' },
  empty: { ...fontStyle('inter', 'regular'), fontSize: 13, color: '#94a3b8', paddingVertical: 10 },
  auditRow: { paddingVertical: 9, borderTopWidth: 1, borderTopColor: '#f1f5f9' },
  auditWhen: { ...fontStyle('inter', 'medium'), fontSize: 11.5, color: '#94a3b8' },
  auditText: { ...fontStyle('inter', 'regular'), fontSize: 13, color: '#334155', marginTop: 2 },
});
