import { describe, expect, it } from 'vitest';
import { SupabaseEmailStore } from './email-store.supabase.js';

type Result = { data: unknown; error: { code?: string; message: string } | null };

/** Records every query-builder call; each awaited query resolves with the next result in `results`. */
function fakeDb(...results: Result[]) {
  const calls: [string, unknown[]][] = [];
  let next = 0;
  const builder: any = new Proxy(
    {},
    {
      get(_t, prop: string) {
        if (prop === 'then') return (resolve: (v: unknown) => void) => resolve(results[Math.min(next++, results.length - 1)]);
        return (...args: unknown[]) => {
          calls.push([prop, args]);
          return builder;
        };
      },
    },
  );
  return { db: { from: (table: string) => (calls.push(['from', [table]]), builder) } as any, calls };
}

const now = new Date('2026-12-13T10:00:00Z');

describe('SupabaseEmailStore', () => {
  it('enqueue inserts a queued row', async () => {
    const { db, calls } = fakeDb({ data: null, error: null });
    expect(await new SupabaseEmailStore(db).enqueue({ userId: 'u1', kind: 'receipt', idemKey: 'receipt/A', payload: { invoiceNo: 'A' } })).toBe(true);
    expect(calls).toContainEqual(['from', ['email_outbox']]);
    expect(calls).toContainEqual(['insert', [{ user_id: 'u1', kind: 'receipt', idem_key: 'receipt/A', payload: { invoiceNo: 'A' } }]]);
  });

  it('enqueue returns false on a duplicate key', async () => {
    const { db } = fakeDb({ data: null, error: { code: '23505', message: 'duplicate' } });
    expect(await new SupabaseEmailStore(db).enqueue({ userId: 'u1', kind: 'receipt', idemKey: 'k', payload: {} })).toBe(false);
  });

  it('enqueue throws on other errors', async () => {
    const { db } = fakeDb({ data: null, error: { code: '42P01', message: 'missing table' } });
    await expect(new SupabaseEmailStore(db).enqueue({ userId: 'u1', kind: 'receipt', idemKey: 'k', payload: {} })).rejects.toThrow('missing table');
  });

  it('due filters queued rows that are due, oldest first, and maps them', async () => {
    const { db, calls } = fakeDb({
      data: [{ id: 'o1', user_id: 'u1', kind: 'receipt', idem_key: 'k', payload: { a: 1 }, status: 'queued', attempts: 2, key_version: 1, next_attempt_at: now.toISOString() }],
      error: null,
    });
    const rows = await new SupabaseEmailStore(db).due(now, 25);
    expect(calls).toContainEqual(['eq', ['status', 'queued']]);
    expect(calls).toContainEqual(['lte', ['next_attempt_at', now.toISOString()]]);
    expect(calls).toContainEqual(['order', ['next_attempt_at', { ascending: true }]]);
    expect(calls).toContainEqual(['limit', [25]]);
    expect(rows).toEqual([{ id: 'o1', userId: 'u1', kind: 'receipt', idemKey: 'k', payload: { a: 1 }, status: 'queued', attempts: 2, keyVersion: 1, nextAttemptAt: now }]);
  });

  it('markSent records the provider id', async () => {
    const { db, calls } = fakeDb({ data: null, error: null });
    await new SupabaseEmailStore(db).markSent('o1', 'em_1', now);
    expect(calls).toContainEqual(['update', [{ status: 'sent', provider_id: 'em_1', sent_at: now.toISOString(), last_error: null }]]);
    expect(calls).toContainEqual(['eq', ['id', 'o1']]);
  });

  it('markRetry stores attempts, key version and the next try', async () => {
    const { db, calls } = fakeDb({ data: null, error: null });
    await new SupabaseEmailStore(db).markRetry('o1', 3, now, 'x'.repeat(600), 2);
    expect(calls).toContainEqual(['update', [{ attempts: 3, key_version: 2, next_attempt_at: now.toISOString(), last_error: 'x'.repeat(500) }]]);
  });

  it('insertInvoice writes snake_case and returns false on a duplicate order', async () => {
    const { db, calls } = fakeDb({ data: null, error: { code: '23505', message: 'dup' } });
    const ok = await new SupabaseEmailStore(db).insertInvoice({
      userId: 'u1',
      invoiceNo: 'A',
      orderId: 'A',
      items: [],
      amount: 1990,
      currency: 'LKR',
      paidAt: now,
      cardBrand: 'Visa',
      cardLast4: '4242',
      payherePaymentId: 'p',
      periodStart: '2026-12-13',
      periodEnd: '2027-01-12',
      nextPayment: '2027-01-13',
    });
    expect(ok).toBe(false);
    expect(calls).toContainEqual(['from', ['invoices']]);
    const insert = calls.find(([m]) => m === 'insert')![1][0] as Record<string, unknown>;
    expect(insert).toMatchObject({ user_id: 'u1', invoice_no: 'A', order_id: 'A', paid_at: now.toISOString(), period_end: '2027-01-12', card_last4: '4242' });
  });

  it('uninvoicedOrders reads completed PayHere orders since the cutoff and drops invoiced ones', async () => {
    const { db, calls } = fakeDb(
      {
        data: [
          { user_id: 'u1', gateway_payment_id: 'A', order_type: 'hint_topup', payment_gateway: 'payhere', status: 'completed', amount_lkr: '590.00', hints_credited: 20, minutes_credited: 0, subscription_id: null, created_at: now.toISOString(), payhere_payment_id: 'p', raw_payload: { method: 'VISA' } },
          { user_id: 'u1', gateway_payment_id: 'B', order_type: 'hint_topup', payment_gateway: 'payhere', status: 'completed', amount_lkr: 590, hints_credited: 20, minutes_credited: 0, subscription_id: null, created_at: now.toISOString(), payhere_payment_id: 'p', raw_payload: null },
        ],
        error: null,
      },
      { data: [{ order_id: 'B' }], error: null },
    );
    const orders = await new SupabaseEmailStore(db).uninvoicedOrders(now, 50);
    expect(calls).toContainEqual(['eq', ['status', 'completed']]);
    expect(calls).toContainEqual(['ilike', ['payment_gateway', 'payhere%']]);
    expect(calls).toContainEqual(['gte', ['created_at', now.toISOString()]]);
    expect(calls).toContainEqual(['in', ['order_id', ['A', 'B']]]);
    expect(orders).toEqual([
      { userId: 'u1', orderId: 'A', orderType: 'hint_topup', gateway: 'payhere', status: 'completed', amountLkr: 590, hintsCredited: 20, minutesCredited: 0, subscriptionId: null, createdAt: now, payherePaymentId: 'p', rawPayload: { method: 'VISA' } },
    ]);
  });

  it('uninvoicedOrders gives a PayHere-managed renewal with no order id a PH-<payment id> number', async () => {
    const { db, calls } = fakeDb(
      {
        data: [
          { user_id: 'u1', gateway_payment_id: null, order_type: 'subscription_renewal', payment_gateway: 'payhere', status: 'completed', amount_lkr: 1990, hints_credited: 0, minutes_credited: 0, subscription_id: 's1', created_at: now.toISOString(), payhere_payment_id: '320099', raw_payload: {} },
          { user_id: 'u1', gateway_payment_id: null, order_type: 'subscription_renewal', payment_gateway: 'payhere', status: 'completed', amount_lkr: 1990, hints_credited: 0, minutes_credited: 0, subscription_id: 's1', created_at: now.toISOString(), payhere_payment_id: null, raw_payload: {} },
        ],
        error: null,
      },
      { data: [], error: null },
    );
    const orders = await new SupabaseEmailStore(db).uninvoicedOrders(now, 50);
    expect(calls).toContainEqual(['in', ['order_id', ['PH-320099']]]);
    expect(orders.map((o) => o.orderId)).toEqual(['PH-320099']);
  });

  it('recipient reads the profile', async () => {
    const { db, calls } = fakeDb({ data: { email: 'a@b.c', display_name: 'Tharindu', phone_number: '+9477' }, error: null });
    expect(await new SupabaseEmailStore(db).recipient('u1')).toEqual({ email: 'a@b.c', name: 'Tharindu', phone: '+9477', confirmedAt: null, bouncedAt: null });
    expect(calls).toContainEqual(['from', ['profiles']]);
  });
});

describe('SupabaseEmailStore address state', () => {
  it('recipient reads confirmed and bounced times', async () => {
    const { db } = fakeDb({ data: { email: 'a@b.c', display_name: 'T', phone_number: null, email_confirmed_at: now.toISOString(), email_bounced_at: null }, error: null });
    expect(await new SupabaseEmailStore(db).recipient('u1')).toEqual({ email: 'a@b.c', name: 'T', phone: null, confirmedAt: now, bouncedAt: null });
  });

  it('recipient copes with migration 041 not run yet', async () => {
    const { db } = fakeDb({ data: null, error: { code: '42703', message: 'column profiles.email_confirmed_at does not exist' } }, { data: { email: 'a@b.c', display_name: 'T', phone_number: null }, error: null });
    expect(await new SupabaseEmailStore(db).recipient('u1')).toEqual({ email: 'a@b.c', name: 'T', phone: null, confirmedAt: null, bouncedAt: null });
  });

  it('unsubscribe upserts and ignores duplicates', async () => {
    const { db, calls } = fakeDb({ data: null, error: null });
    await new SupabaseEmailStore(db).unsubscribe('u1', 'progress');
    expect(calls).toContainEqual(['from', ['email_unsubscribes']]);
    expect(calls).toContainEqual(['upsert', [{ user_id: 'u1', category: 'progress' }, { onConflict: 'user_id,category', ignoreDuplicates: true }]]);
  });

  it('isUnsubscribed checks the row', async () => {
    const { db, calls } = fakeDb({ data: { user_id: 'u1' }, error: null });
    expect(await new SupabaseEmailStore(db).isUnsubscribed('u1', 'reminders')).toBe(true);
    expect(calls).toContainEqual(['eq', ['category', 'reminders']]);
  });

  it('marketingSentSince counts sent marketing rows', async () => {
    const { db, calls } = fakeDb({ data: null, error: null, count: 2 } as any);
    expect(await new SupabaseEmailStore(db).marketingSentSince('u1', now)).toBe(2);
    expect(calls).toContainEqual(['in', ['kind', ['weekly_report', 'week_away', 'something_new', 'admin_news', 'admin_offer']]]);
    expect(calls).toContainEqual(['gte', ['sent_at', now.toISOString()]]);
  });

  it('statusCounts counts each state for keys starting with the prefix, with LIKE wildcards escaped', async () => {
    const { db, calls } = fakeDb({ data: null, error: null, count: 3 } as any);
    expect(await new SupabaseEmailStore(db).statusCounts('admin/a_b/')).toEqual({ queued: 3, sent: 3, skipped: 3, failed: 3 });
    expect(calls).toContainEqual(['like', ['idem_key', 'admin/a\\_b/%']]);
    expect(calls).toContainEqual(['eq', ['status', 'skipped']]);
  });

  it('markBounced matches the address without case', async () => {
    const { db, calls } = fakeDb({ data: [{ id: 'u1' }], error: null });
    expect(await new SupabaseEmailStore(db).markBounced('A@B.co')).toBe(1);
    expect(calls).toContainEqual(['ilike', ['email', 'a@b.co']]);
  });

  it('welcomeFacts: a Starter learner who never paid can get the intro offer', async () => {
    const { db } = fakeDb({ data: { plan_tier: 'starter', intro_offer_used_at: null, migrated_from_plan: null }, error: null }, { data: [], error: null });
    expect(await new SupabaseEmailStore(db).welcomeFacts('u1')).toEqual({ paid: false, introOfferAvailable: true });
  });

  it('welcomeFacts: Premium, a used offer or an earlier paid subscription means no offer', async () => {
    const premium = fakeDb({ data: { plan_tier: 'premium', intro_offer_used_at: null, migrated_from_plan: null }, error: null }, { data: [], error: null });
    expect(await new SupabaseEmailStore(premium.db).welcomeFacts('u1')).toEqual({ paid: true, introOfferAvailable: false });
    const used = fakeDb({ data: { plan_tier: 'starter', intro_offer_used_at: now.toISOString(), migrated_from_plan: null }, error: null }, { data: [], error: null });
    expect(await new SupabaseEmailStore(used.db).welcomeFacts('u1')).toEqual({ paid: false, introOfferAvailable: false });
    const paidBefore = fakeDb({ data: { plan_tier: 'starter', intro_offer_used_at: null, migrated_from_plan: null }, error: null }, { data: [{ id: 's1' }], error: null });
    expect(await new SupabaseEmailStore(paidBefore.db).welcomeFacts('u1')).toEqual({ paid: false, introOfferAvailable: false });
  });

  it('welcomeFacts: a number that used the intro offer on a deleted account gets no offer', async () => {
    const starter = { data: { plan_tier: 'starter', phone_number: '+94770000123', intro_offer_used_at: null, migrated_from_plan: null }, error: null };
    const usedBefore = fakeDb(starter, { data: [], error: null }, { data: [{ offer: 'intro_offer' }], error: null });
    expect(await new SupabaseEmailStore(usedBefore.db, 'test-secret-not-real').welcomeFacts('u1')).toEqual({ paid: false, introOfferAvailable: false });
    expect(usedBefore.calls).toContainEqual(['from', ['offer_usage_markers']]);
    const fresh = fakeDb(starter, { data: [], error: null }, { data: [], error: null });
    expect(await new SupabaseEmailStore(fresh.db, 'test-secret-not-real').welcomeFacts('u1')).toEqual({ paid: false, introOfferAvailable: true });
  });

  it('welcomeFacts: when the profile cannot be read, no offer is shown', async () => {
    const { db } = fakeDb({ data: null, error: { code: 'XX000', message: 'boom' } });
    expect(await new SupabaseEmailStore(db).welcomeFacts('u1')).toEqual({ paid: false, introOfferAvailable: false });
  });

  it('resubscribe deletes the unsubscribe row', async () => {
    const { db, calls } = fakeDb({ data: null, error: null });
    await new SupabaseEmailStore(db).resubscribe('u1', 'progress');
    expect(calls).toEqual([['from', ['email_unsubscribes']], ['delete', []], ['eq', ['user_id', 'u1']], ['eq', ['category', 'progress']]]);
  });

  it('invoicesFor lists the learner’s invoices newest first', async () => {
    const { db, calls } = fakeDb({ data: [{ user_id: 'u1', invoice_no: 'A', order_id: 'A', items: [], amount: '750.00', paid_at: now.toISOString() }], error: null });
    const list = await new SupabaseEmailStore(db).invoicesFor('u1', 50);
    expect(list).toMatchObject([{ invoiceNo: 'A', amount: 750, paidAt: now }]);
    expect(calls).toContainEqual(['eq', ['user_id', 'u1']]);
    expect(calls).toContainEqual(['order', ['paid_at', { ascending: false }]]);
    expect(calls).toContainEqual(['limit', [50]]);
  });
});
