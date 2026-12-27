import type { SupabaseClient } from '@supabase/supabase-js';
import { createHash } from 'node:crypto';
import { isPaidTier } from '../billing/plan-rules.js';
import { MARKETING_KINDS, type WelcomeFacts, type EmailCategory, type EmailKind, type EmailStore, type InvoiceRow, type NewOutboxRow, type OrderFacts, type OutboxRow, type OutboxStatus, type Recipient, type SubFacts } from './email-store.js';
import { INTRO_OFFER, hasUsedOffer } from '../billing/offer-markers.js';

const MISSING_COLUMN = /42703|PGRST204|column/i;
/** Escapes % and _ so an address is matched literally by ILIKE. */
const likeLiteral = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);
const hashOf = (email: string) => createHash('sha256').update(email.trim().toLowerCase()).digest('hex').slice(0, 12);

const UNIQUE_VIOLATION = '23505';

function invoiceFromRow(r: any): InvoiceRow {
  return {
    userId: r.user_id,
    invoiceNo: r.invoice_no,
    orderId: r.order_id,
    items: r.items ?? [],
    amount: Number(r.amount),
    currency: 'LKR',
    paidAt: new Date(r.paid_at),
    cardBrand: r.card_brand,
    cardLast4: r.card_last4,
    payherePaymentId: r.payhere_payment_id,
    periodStart: r.period_start,
    periodEnd: r.period_end,
    nextPayment: r.next_payment,
  };
}

function fail(what: string, error: { message: string }): never {
  throw new Error(`${what}: ${error.message}`);
}

/** EmailStore on Supabase tables email_outbox and invoices (migration 040). */
export class SupabaseEmailStore implements EmailStore {
  /** `offerMarkerSecret`: OFFER_MARKER_SECRET, so a number that used the intro offer on a deleted
   *  account is not offered it again (billing/offer-markers.ts). Without it markers are not checked. */
  constructor(
    private readonly db: SupabaseClient,
    private readonly offerMarkerSecret: string | null = null,
  ) {}

  async enqueue(row: NewOutboxRow): Promise<boolean> {
    const { error } = await this.db
      .from('email_outbox')
      .insert({ user_id: row.userId, kind: row.kind, idem_key: row.idemKey, payload: row.payload });
    if (!error) return true;
    if (error.code === UNIQUE_VIOLATION) return false;
    fail('email_outbox insert', error);
  }

  async due(now: Date, limit: number): Promise<OutboxRow[]> {
    const { data, error } = await this.db
      .from('email_outbox')
      .select('id, user_id, kind, idem_key, payload, status, attempts, key_version, next_attempt_at')
      .eq('status', 'queued')
      .lte('next_attempt_at', now.toISOString())
      .order('next_attempt_at', { ascending: true })
      .limit(limit);
    if (error) fail('email_outbox due', error);
    return (data ?? []).map((r: any) => ({
      id: r.id,
      userId: r.user_id,
      kind: r.kind as EmailKind,
      idemKey: r.idem_key,
      payload: r.payload ?? {},
      status: r.status,
      attempts: r.attempts ?? 0,
      keyVersion: r.key_version ?? 0,
      nextAttemptAt: new Date(r.next_attempt_at),
    }));
  }

  private async update(id: string, patch: Record<string, unknown>): Promise<void> {
    const { error } = await this.db.from('email_outbox').update(patch).eq('id', id);
    if (error) fail('email_outbox update', error);
  }

  markSent(id: string, providerId: string, now: Date): Promise<void> {
    return this.update(id, { status: 'sent', provider_id: providerId, sent_at: now.toISOString(), last_error: null });
  }

  markRetry(id: string, attempts: number, nextAttemptAt: Date, error: string, keyVersion: number): Promise<void> {
    return this.update(id, { attempts, key_version: keyVersion, next_attempt_at: nextAttemptAt.toISOString(), last_error: error.slice(0, 500) });
  }

  markFinal(id: string, status: 'failed' | 'skipped', attempts: number, error: string): Promise<void> {
    return this.update(id, { status, attempts, last_error: error.slice(0, 500) });
  }

  async insertInvoice(inv: InvoiceRow): Promise<boolean> {
    const { error } = await this.db.from('invoices').insert({
      user_id: inv.userId,
      invoice_no: inv.invoiceNo,
      order_id: inv.orderId,
      items: inv.items,
      amount: inv.amount,
      currency: inv.currency,
      paid_at: inv.paidAt.toISOString(),
      card_brand: inv.cardBrand,
      card_last4: inv.cardLast4,
      payhere_payment_id: inv.payherePaymentId,
      period_start: inv.periodStart,
      period_end: inv.periodEnd,
      next_payment: inv.nextPayment,
    });
    if (!error) return true;
    if (error.code === UNIQUE_VIOLATION) return false;
    fail('invoices insert', error);
  }

  async invoice(invoiceNo: string): Promise<InvoiceRow | null> {
    const { data, error } = await this.db.from('invoices').select('*').eq('invoice_no', invoiceNo).maybeSingle();
    if (error) fail('invoices read', error);
    return data ? invoiceFromRow(data) : null;
  }

  async invoicesFor(userId: string, limit: number): Promise<InvoiceRow[]> {
    const { data, error } = await this.db.from('invoices').select('*').eq('user_id', userId).order('paid_at', { ascending: false }).limit(limit);
    if (error) fail('invoices list', error);
    return (data ?? []).map(invoiceFromRow);
  }

  async recipient(userId: string): Promise<Recipient> {
    let { data, error } = await this.db
      .from('profiles')
      .select('email, display_name, phone_number, email_confirmed_at, email_bounced_at')
      .eq('id', userId)
      .maybeSingle();
    if (error && MISSING_COLUMN.test(`${error.code} ${error.message}`)) {
      // Migration 041 not run yet: billing email still works; nothing counts as confirmed.
      ({ data, error } = await this.db.from('profiles').select('email, display_name, phone_number').eq('id', userId).maybeSingle());
    }
    if (error) fail('profiles read', error);
    const r: any = data ?? {};
    return {
      email: r.email?.trim() || null,
      name: r.display_name?.trim() || null,
      phone: r.phone_number || null,
      confirmedAt: r.email_confirmed_at ? new Date(r.email_confirmed_at) : null,
      bouncedAt: r.email_bounced_at ? new Date(r.email_bounced_at) : null,
    };
  }

  async isUnsubscribed(userId: string, category: EmailCategory): Promise<boolean> {
    const { data, error } = await this.db.from('email_unsubscribes').select('user_id').eq('user_id', userId).eq('category', category).maybeSingle();
    if (error) fail('email_unsubscribes read', error);
    return Boolean(data);
  }

  async unsubscribe(userId: string, category: EmailCategory): Promise<void> {
    const { error } = await this.db
      .from('email_unsubscribes')
      .upsert({ user_id: userId, category }, { onConflict: 'user_id,category', ignoreDuplicates: true });
    if (error) fail('email_unsubscribes write', error);
  }

  async statusCounts(prefix: string): Promise<Record<OutboxStatus, number>> {
    const like = `${prefix.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const statuses: OutboxStatus[] = ['queued', 'sent', 'skipped', 'failed'];
    const counts = await Promise.all(
      statuses.map(async (s) => {
        const { count, error } = await this.db.from('email_outbox').select('id', { count: 'exact', head: true }).like('idem_key', like).eq('status', s);
        if (error) fail('email_outbox count', error);
        return count ?? 0;
      }),
    );
    return Object.fromEntries(statuses.map((s, i) => [s, counts[i]])) as Record<OutboxStatus, number>;
  }

  async marketingSentSince(userId: string, since: Date): Promise<number> {
    const { count, error } = await this.db
      .from('email_outbox')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)
      .eq('status', 'sent')
      .in('kind', MARKETING_KINDS)
      .gte('sent_at', since.toISOString());
    if (error) fail('email_outbox count', error);
    return count ?? 0;
  }

  async confirmEmail(userId: string, emailHash: string): Promise<boolean> {
    const { email } = await this.recipient(userId);
    if (!email || hashOf(email) !== emailHash) return false;
    const { error } = await this.db.from('profiles').update({ email_confirmed_at: new Date().toISOString() }).eq('id', userId);
    if (error) fail('profiles confirm', error);
    return true;
  }

  async markBounced(email: string): Promise<number> {
    const { data, error } = await this.db
      .from('profiles')
      .update({ email_bounced_at: new Date().toISOString() })
      .ilike('email', likeLiteral(email.trim().toLowerCase()))
      .select('id');
    if (error) fail('profiles bounce', error);
    return (data ?? []).length;
  }

  async usersWithEmail(email: string): Promise<string[]> {
    const { data, error } = await this.db.from('profiles').select('id').ilike('email', likeLiteral(email.trim().toLowerCase()));
    if (error) fail('profiles read', error);
    return (data ?? []).map((r: any) => r.id);
  }

  async resubscribe(userId: string, category: EmailCategory): Promise<void> {
    const { error } = await this.db.from('email_unsubscribes').delete().eq('user_id', userId).eq('category', category);
    if (error) fail('email_unsubscribes delete', error);
  }

  async welcomeFacts(userId: string): Promise<WelcomeFacts> {
    const { data, error } = await this.db.from('profiles').select('plan_tier, phone_number, intro_offer_used_at, migrated_from_plan').eq('id', userId).maybeSingle();
    if (error || !data) return { paid: false, introOfferAvailable: false };
    const p: any = data;
    const paid = isPaidTier(p.plan_tier);
    if (paid || p.intro_offer_used_at || p.migrated_from_plan) return { paid, introOfferAvailable: false };
    const { data: subs, error: subErr } = await this.db.from('subscriptions').select('id').eq('user_id', userId).gt('installments_paid', 0).limit(1);
    if (subErr || (Array.isArray(subs) && subs.length > 0)) return { paid, introOfferAvailable: false };
    if (await hasUsedOffer(this.db, this.offerMarkerSecret, p.phone_number || '', INTRO_OFFER)) {
      return { paid, introOfferAvailable: false };
    }
    return { paid, introOfferAvailable: true };
  }

  async resetAddressState(userId: string): Promise<void> {
    const { error } = await this.db.from('profiles').update({ email_confirmed_at: null, email_bounced_at: null }).eq('id', userId);
    if (error && !MISSING_COLUMN.test(`${error.code} ${error.message}`)) fail('profiles reset', error);
  }

  async uninvoicedOrders(since: Date, limit: number): Promise<OrderFacts[]> {
    const { data, error } = await this.db
      .from('orders')
      .select(
        'user_id, gateway_payment_id, order_type, payment_gateway, status, amount_lkr, hints_credited, minutes_credited, subscription_id, created_at, payhere_payment_id, raw_payload',
      )
      .eq('status', 'completed')
      .ilike('payment_gateway', 'payhere%')
      .gte('created_at', since.toISOString())
      .order('created_at', { ascending: true })
      .limit(limit);
    if (error) fail('orders read', error);
    // Renewals that PayHere charges on its own schedule are stored without gateway_payment_id;
    // their invoice number is the PayHere payment id.
    const orderIdOf = (r: any): string | null => r.gateway_payment_id || (r.payhere_payment_id ? `PH-${r.payhere_payment_id}` : null);
    const rows = (data ?? []).filter((r: any) => orderIdOf(r));
    if (!rows.length) return [];

    const ids = rows.map((r: any) => orderIdOf(r) as string);
    const { data: done, error: invErr } = await this.db.from('invoices').select('order_id').in('order_id', ids);
    if (invErr) fail('invoices read', invErr);
    const invoiced = new Set((done ?? []).map((d: any) => d.order_id));

    return rows
      .filter((r: any) => !invoiced.has(orderIdOf(r)))
      .map((r: any) => ({
        userId: r.user_id,
        orderId: orderIdOf(r) as string,
        orderType: r.order_type ?? '',
        gateway: r.payment_gateway ?? '',
        status: r.status,
        amountLkr: Number(r.amount_lkr) || 0,
        hintsCredited: Number(r.hints_credited) || 0,
        minutesCredited: Number(r.minutes_credited) || 0,
        subscriptionId: r.subscription_id ?? null,
        createdAt: new Date(r.created_at),
        payherePaymentId: r.payhere_payment_id ?? null,
        rawPayload: r.raw_payload ?? {},
      }));
  }

  async subscriptionFacts(subscriptionId: string | null, userId: string): Promise<SubFacts | null> {
    let q = this.db.from('subscriptions').select('next_billing_date, card_masked, payment_method');
    q = subscriptionId ? q.eq('id', subscriptionId) : q.eq('user_id', userId).order('created_at', { ascending: false }).limit(1);
    const { data, error } = await q.maybeSingle();
    if (error) fail('subscriptions read', error);
    if (!data) return null;
    const r: any = data;
    return { nextBillingDate: r.next_billing_date ?? null, cardMasked: r.card_masked ?? null, method: r.payment_method ?? null };
  }
}
