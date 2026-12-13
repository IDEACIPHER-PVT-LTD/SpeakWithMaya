import { describe, expect, it } from 'vitest';
import { renderEmail, type EmailCtx, type SiteInfo } from './templates.js';
import type { InvoiceRow } from './email-store.js';

const invoice: InvoiceRow = {
  userId: 'u1',
  invoiceNo: 'MAYA-SUB-48213',
  orderId: 'MAYA-SUB-48213',
  items: [{ label: 'Premium, monthly', period: '13 Dec 2026 to 12 Jan 2027', qty: 1, amount: 1990 }],
  amount: 1990,
  currency: 'LKR',
  paidAt: new Date('2026-12-13T05:12:00Z'),
  cardBrand: 'Visa',
  cardLast4: '4242',
  payherePaymentId: '320027',
  periodStart: '2026-12-13',
  periodEnd: '2027-01-12',
  nextPayment: '2027-01-13',
};

const site: SiteInfo = {
  webOrigin: 'https://app.example.com',
  header: { companyName: 'Idea Cipher (Pvt) Ltd', postalAddress: '12 Galle Road, Colombo 03', supportEmail: 'help@example.com' },
};

const render = (ctx: EmailCtx, s: SiteInfo = site) => renderEmail(ctx, s);

describe('renderEmail', () => {
  it('welcome to Premium carries the board text, the receipt and the PDF name', () => {
    const e = render({ kind: 'premium_welcome', name: 'Tharindu', invoice });
    expect(e.subject).toBe("You're on Premium 🎉");
    for (const s of [
      'You&#39;re on Premium, Tharindu! 🎉',
      'Thank you. Your Premium plan is active now, so you can go straight back to practising.',
      'Unlimited talk time with Maya',
      'All conversations unlocked, including Workplace, Travel and IELTS',
      'A fresh set of hints every month',
      'Start practising',
      'href="https://app.example.com/dashboard"',
      'Your receipt',
      'MAYA-SUB-48213',
      '13 Dec 2026 to 12 Jan 2027',
      'Visa ending 4242',
      '13 Jan 2027',
      'LKR 1,990.00',
      'Invoice-MAYA-SUB-48213.pdf',
      'To stop renewing, go to Account › Plan in the app.',
      'Idea Cipher (Pvt) Ltd, 12 Galle Road, Colombo 03',
      'src="https://app.example.com/email/celebrate.png"',
    ]) {
      expect(e.html, s).toContain(s);
    }
  });

  it('receipt for a renewal says Payment received and links Contact us to support', () => {
    const e = render({ kind: 'receipt', name: 'Tharindu', invoice: { ...invoice, items: [{ ...invoice.items[0], label: 'Premium, monthly (renewal)' }] } });
    expect(e.subject).toBe('Your Maya receipt MAYA-SUB-48213');
    expect(e.html).toContain('Payment received');
    expect(e.html).toContain('Thanks, Tharindu. Here&#39;s your receipt for this payment.');
    expect(e.html).toContain('Premium, monthly (renewal)');
    expect(e.html).toContain('Next payment');
    expect(e.html).toContain('href="mailto:help@example.com"');
    expect(e.html).toContain('src="https://app.example.com/email/thumb.png"');
  });

  it('receipt for a hint pack has no period or next payment rows', () => {
    const e = render({
      kind: 'receipt',
      name: 'Tharindu',
      invoice: { ...invoice, items: [{ label: 'Hint pack, 20 hints', period: null, qty: 1, amount: 590 }], amount: 590, periodStart: null, periodEnd: null, nextPayment: null },
    });
    expect(e.html).toContain('Hint pack, 20 hints');
    expect(e.html).not.toContain('Period');
    expect(e.html).not.toContain('Next payment');
    expect(e.html).toContain('LKR 590.00');
  });

  it('greets without a name when the learner has none', () => {
    expect(render({ kind: 'receipt', name: null, invoice }).html).toContain('Thanks. Here&#39;s your receipt for this payment.');
    expect(render({ kind: 'premium_welcome', name: null, invoice }).html).toContain('You&#39;re on Premium! 🎉');
  });

  it('payment failed carries the board text and a Pay now button to the account screen', () => {
    const e = render({ kind: 'payment_failed', name: 'Tharindu', amount: 1990, triedOn: '2026-12-13' });
    expect(e.subject).toBe("Payment failed: we couldn't renew your Premium");
    for (const s of [
      'Payment failed',
      'We couldn&#39;t renew your Premium',
      'Your bank declined the payment for your Premium plan. Pay now to keep practising without a break.',
      'Premium, monthly',
      'LKR 1,990.00',
      '13 Dec 2026',
      'Pay now',
      'href="https://app.example.com/account"',
      'Update your card',
      'src="https://app.example.com/email/payment.png"',
    ]) {
      expect(e.html, s).toContain(s);
    }
    expect(e.html).not.toContain('PDF invoice is attached');
  });

  it('intro ending names the date and the full price', () => {
    const e = render({ kind: 'intro_ending', name: 'Tharindu', chargeOn: '2027-03-13', fullPrice: 1990 });
    expect(e.subject).toBe('Your Premium price changes on 13 Mar 2027');
    expect(e.html).toContain('From 13 Mar 2027, Premium is LKR 1,990.00 a month.');
    expect(e.text).toContain('From 13 Mar 2027, Premium is LKR 1,990.00 a month.');
  });

  it('cancelled names the last Premium day', () => {
    const e = render({ kind: 'cancelled', name: 'Tharindu', endsOn: '2027-01-12' });
    expect(e.subject).toBe('Your Premium is cancelled');
    expect(e.html).toContain('You keep Premium until 12 Jan 2027.');
  });

  it('escapes the learner name', () => {
    const e = render({ kind: 'receipt', name: '<script>x</script>', invoice });
    expect(e.html).not.toContain('<script>');
    expect(e.html).toContain('&lt;script&gt;');
  });

  it('plain-text part has no HTML and keeps the key facts', () => {
    const e = render({ kind: 'premium_welcome', name: 'Tharindu', invoice });
    expect(e.text).not.toMatch(/<[a-z]/i);
    expect(e.text).toContain("You're on Premium, Tharindu! 🎉");
    expect(e.text).toContain('Total paid: LKR 1,990.00');
    expect(e.text).toContain('https://app.example.com/dashboard');
  });

  it('leaves the company line out when the header is not set', () => {
    const e = render({ kind: 'payment_failed', name: null, amount: 1990, triedOn: '2026-12-13' }, { ...site, header: null });
    expect(e.html).not.toContain('Idea Cipher');
    expect(e.html).toContain('This is a billing email about your account, so it is always sent.');
  });
});
