#!/usr/bin/env node
/**
 * One-time move of existing paid learners to the single Premium plan (migration 032 first!).
 *
 *   node scripts/migrate-to-premium.mjs            # dry run: prints what would change, writes nothing
 *   node scripts/migrate-to-premium.mjs --apply    # writes the changes
 *
 * Needs SUPABASE_URL and SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY) in the environment.
 *
 * Rules (agreed 2026-12-06):
 *  - basic (3600/mo), pro (5400/mo), premium (7200/mo), 3-months-pro (8640/3 mo):
 *    Premium now (unlimited minutes + monthly hints). The current paid period is kept
 *    (next_billing_date unchanged); every later charge is the Premium price (3600) monthly.
 *  - Pro Pass trials, Starter and telco learners: unchanged.
 *  - Test accounts (monthly_minutes_allowance >= 9000): unchanged (stats rely on that allowance).
 *  - Old PayHere-managed recurring subscriptions (no saved-card token) would be listed for manual
 *    action. Production had none on 2026-12-06 (all subscriptions use saved-card charging).
 *
 * Safe to re-run: learners that already have migrated_from_plan are skipped.
 */
import { createClient } from '@supabase/supabase-js';

const APPLY = process.argv.includes('--apply');
const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error('Set SUPABASE_URL and SUPABASE_SECRET_KEY first.');
  process.exit(1);
}
const db = createClient(url, key);
const PAID = ['basic', 'pro', 'premium'];

async function pageAll(build) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await build().range(from, from + 999);
    if (error) throw new Error(error.message);
    out.push(...(data || []));
    if (!data || data.length < 1000) return out;
  }
}

function oldPlanId(profile, sub) {
  if (sub && (sub.billing_cycle === '3 Month' || Number(sub.amount_lkr) === 8640)) return '3-months-pro';
  if (profile?.billing_cycle === 'quarterly') return '3-months-pro';
  return String(sub?.plan_tier || profile?.plan_tier || 'pro').toLowerCase();
}

async function main() {
  const { data: cfg, error: cfgErr } = await db.from('plan_config').select('*').eq('id', 'premium').maybeSingle();
  if (cfgErr || !cfg) {
    console.error('plan_config not found. Run database/032_premium_plan_and_hint_packs.sql first.');
    process.exit(1);
  }
  const price = Number(cfg.price_lkr);
  const hints = Number(cfg.hints_per_period);
  console.log(`Premium price LKR ${price}/month, ${hints} hints/month. Mode: ${APPLY ? 'APPLY' : 'DRY RUN'}\n`);

  const profiles = await pageAll(() =>
    db
      .from('profiles')
      .select('id, plan_tier, plan_status, billing_cycle, monthly_minutes_allowance, add_on_minutes_balance, minutes_reset_at, migrated_from_plan')
      .in('plan_tier', PAID)
      .order('id'),
  );
  const subs = await pageAll(() =>
    db
      .from('subscriptions')
      .select('id, user_id, plan_tier, billing_cycle, amount_lkr, status, next_billing_date, customer_token, payhere_subscription_id, created_at')
      .in('status', ['ACTIVE', 'PAST_DUE'])
      .order('created_at', { ascending: false }),
  );
  const subByUser = new Map();
  for (const s of subs) if (!subByUser.has(s.user_id)) subByUser.set(s.user_id, s);

  const rows = [];
  const manual = [];
  for (const p of profiles) {
    if (p.migrated_from_plan) continue;
    if (String(p.plan_status).toLowerCase() === 'trialing') continue; // Pro Pass trial: unchanged
    // Test accounts (allowance >= 9000) are recognised by that allowance in the stats; leave them.
    if (Number(p.monthly_minutes_allowance || 0) >= 9000) continue;
    const sub = subByUser.get(p.id) || null;
    const from = oldPlanId(p, sub);
    const legacyRecurring = sub && !sub.customer_token && sub.payhere_subscription_id;
    rows.push({ p, sub, from, legacyRecurring });
    if (legacyRecurring) manual.push({ p, sub, from });
  }

  console.log('user_id                               | old plan      | status    | paid until  | next charge');
  console.log('--------------------------------------+---------------+-----------+-------------+------------');
  for (const r of rows) {
    const until = r.sub?.next_billing_date || (r.p.minutes_reset_at || '').slice(0, 10) || '-';
    const next = r.sub ? (r.legacyRecurring ? `OLD ${r.sub.amount_lkr} (PayHere)` : `LKR ${price}`) : 'none (no card sub)';
    console.log(
      `${r.p.id} | ${r.from.padEnd(13)} | ${String(r.p.plan_status).padEnd(9)} | ${String(until).padEnd(11)} | ${next}`,
    );
  }
  const count = (id) => rows.filter((r) => r.from === id).length;
  console.log(
    `\n${rows.length} learner(s): basic ${count('basic')}, pro ${count('pro')}, premium ${count('premium')}, 3-months-pro ${count('3-months-pro')}`,
  );
  if (manual.length) {
    console.log(`\n⚠ ${manual.length} old PayHere-managed recurring subscription(s) keep their old PayHere amount.`);
    console.log('  Cancel them in the PayHere portal and ask the learner to subscribe again, or leave them:');
    for (const m of manual) console.log(`  - ${m.p.id} (${m.from}) PayHere sub ${m.sub.payhere_subscription_id}, LKR ${m.sub.amount_lkr}`);
  }

  if (!APPLY) {
    console.log('\nDry run only. Re-run with --apply to write these changes.');
    return;
  }

  let ok = 0;
  let failed = 0;
  for (const r of rows) {
    const nowIso = new Date().toISOString();
    const isActive = String(r.p.plan_status).toLowerCase() === 'active';
    const profileUpdate = {
      plan_tier: 'premium',
      billing_cycle: 'monthly',
      monthly_minutes_allowance: 0,
      minutes_balance: r.p.add_on_minutes_balance || 0,
      migrated_from_plan: r.from,
      updated_at: nowIso,
      ...(isActive ? { hints_balance: hints } : {}),
    };
    const { error: pErr } = await db.from('profiles').update(profileUpdate).eq('id', r.p.id).is('migrated_from_plan', null);
    if (pErr) {
      failed++;
      console.error(`✗ profile ${r.p.id}: ${pErr.message}`);
      continue;
    }
    if (r.sub && !r.legacyRecurring) {
      const { error: sErr } = await db
        .from('subscriptions')
        .update({
          plan_tier: 'premium',
          billing_cycle: '1 Month',
          amount_lkr: price,
          intro_cycles_remaining: 0,
          updated_at: nowIso,
        })
        .eq('id', r.sub.id);
      if (sErr) {
        failed++;
        console.error(`✗ subscription ${r.sub.id}: ${sErr.message}`);
        continue;
      }
    } else if (r.sub && r.legacyRecurring) {
      await db.from('subscriptions').update({ plan_tier: 'premium', updated_at: nowIso }).eq('id', r.sub.id);
    }
    ok++;
  }
  console.log(`\nDone: ${ok} moved to Premium, ${failed} failed.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
