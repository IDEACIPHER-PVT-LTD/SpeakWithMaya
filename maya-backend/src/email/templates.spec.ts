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
    expect(e.subject).toBe("You're on Premium 🎉 Your receipt is inside");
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
    expect(e.subject).toBe('Your Maya receipt: LKR 1,990.00 (MAYA-SUB-48213)');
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
    expect(e.subject).toBe("Your Premium payment didn't go through");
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
    expect(e.subject).toBe('Your Premium intro price ends on 13 Mar 2027');
    expect(e.html).toContain('From 13 Mar 2027, Premium is LKR 1,990.00 a month.');
    expect(e.text).toContain('From 13 Mar 2027, Premium is LKR 1,990.00 a month.');
  });

  it('cancelled names the last Premium day', () => {
    const e = render({ kind: 'cancelled', name: 'Tharindu', endsOn: '2027-01-12' });
    expect(e.subject).toMatch(/^Your Premium is cancelled\. You have it until \d{1,2} \w{3} \d{4}$/);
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

describe('renderEmail account and marketing kinds', () => {
  const unsub = 'https://api.example.com/v1/email/unsubscribe?token=abc';

  const starter = ['5 minutes of talking with Maya every day', '2 hints in every call', 'Level 1 of the roadmap', 'Voice captions'];
  const offer = { percent: 20, introPrice: 2880, price: 3600, introMonths: 3, hints: 50 };

  it('welcome keeps the board text, shows the Starter plan and the 20% offer, and ends with Get Premium', () => {
    const e = render({ kind: 'welcome', name: 'Tharindu', starter, offer, confirmUrl: null });
    expect(e.subject).toBe("Welcome to Maya 👋 Here's 20% off Premium");
    for (const s of [
      'Welcome to Maya, Tharindu! 👋',
      'I&#39;m Maya, your English speaking partner. We&#39;ll chat about everyday things, like ordering food or a job interview, and I&#39;ll help you sound more natural as we go.',
      'You&#39;re on the free Starter plan. Here&#39;s what you get:',
      ...starter,
      '20% off Premium',
      'LKR 2,880 a month for your first 3 months, then LKR 3,600.',
      'Unlimited talk time, every roadmap level and 50 hints a month.',
      'Get Premium',
      'href="https://app.example.com/upgrade"',
      'Ready to talk?',
      'Start your first chat',
      'href="https://app.example.com/dashboard"',
      'You&#39;re getting this because you signed up for SpeakwithMaya with this address. Didn&#39;t sign up? Ignore this email and nothing more will be sent.',
      'src="https://app.example.com/email/waving.png"',
    ]) {
      expect(e.html, s).toContain(s);
    }
    for (const gone of ['onfirm', 'nsubscribe']) expect(e.html).not.toContain(gone);
    expect(e.text).toContain('Get Premium: https://app.example.com/upgrade');
  });

  it('welcome without the intro offer still shows Starter and Get Premium, with no discount', () => {
    const e = render({ kind: 'welcome', name: null, starter, offer: null, confirmUrl: null });
    expect(e.subject).toBe("Welcome to Maya 👋 Here's what your Starter plan includes");
    expect(e.html).toContain('Welcome to Maya! 👋');
    expect(e.html).toContain('Get Premium');
    expect(e.html).not.toContain('% off');
  });

  it('welcome for a Premium learner has no plan list, no offer and a Start practising button', () => {
    const e = render({ kind: 'welcome', name: 'Tharindu', starter: null, offer: null, confirmUrl: null });
    expect(e.subject).toBe('Welcome to Maya 👋');
    expect(e.html).not.toContain('Starter');
    expect(e.html).not.toContain('Get Premium');
    expect(e.html).toContain('Start practising');
  });

  it('welcome outside Sri Lanka keeps the confirm button and shows no plan or offer', () => {
    const e = render({ kind: 'welcome', name: 'Tharindu', starter: null, offer: null, confirmUrl: 'https://api.example.com/v1/email/confirm?token=c' });
    expect(e.subject).toBe('Welcome to Maya 👋 Please confirm your email');
    for (const s of [
      'Welcome to Maya, Tharindu! 👋',
      'First, please confirm this is your email. Then I can send you your weekly progress.',
      'Confirm my email',
      'href="https://api.example.com/v1/email/confirm?token=c"',
      'Start your first chat',
    ]) {
      expect(e.html, s).toContain(s);
    }
    expect(e.html).not.toContain('Get Premium');
    expect(e.html).not.toContain('Starter');
  });

  it('weekly report shows days, minutes and XP, Keep it going, and the unsubscribe links', () => {
    const e = render({ kind: 'weekly_report', name: 'Tharindu', days: 4, minutes: 23, xp: 120, unsubscribeUrl: unsub });
    expect(e.subject).toBe('Your week with Maya: 4 days and 23 minutes of English');
    for (const s of [
      'Your week with Maya',
      'You practised on 4 days this week, Tharindu. That&#39;s how habits are built.',
      '>4<',
      'days practised',
      '>23<',
      'minutes talking',
      '>+120<',
      'XP earned',
      'Keep it going',
      'You get this every Sunday.',
      `href="${unsub}"`,
      'Stop weekly reports',
      'Manage emails',
      'href="https://app.example.com/account"',
      'src="https://app.example.com/email/thumb.png"',
    ]) {
      expect(e.html, s).toContain(s);
    }
    expect(e.text).toContain(`Stop weekly reports: ${unsub}`);
  });

  it('weekly report says 1 day and hides the XP tile at 0', () => {
    const e = render({ kind: 'weekly_report', name: null, days: 1, minutes: 5, xp: 0, unsubscribeUrl: unsub });
    expect(e.html).toContain('You practised on 1 day this week. That&#39;s how habits are built.');
    expect(e.html).not.toContain('XP earned');
    expect(e.subject).toBe('Your week with Maya: 1 day and 5 minutes of English');
  });

  it('a week away mentions the streak only when there was one', () => {
    const withStreak = render({ kind: 'week_away', name: 'Tharindu', streak: 3, unsubscribeUrl: unsub });
    expect(withStreak.subject).toBe("Tharindu, it's been a week. 5 minutes with Maya today?");
    expect(withStreak.html).toContain('Maya misses you, Tharindu');
    expect(withStreak.html).toContain('It&#39;s been 7 days since our last chat. Your 3-day streak is waiting to start again, and five minutes is enough.');
    expect(withStreak.html).toContain('Start a 5-minute chat');
    expect(withStreak.html).toContain('You get this when you have been away for a while.');
    expect(withStreak.html).toContain('Stop these reminders');
    expect(withStreak.html).toContain('src="https://app.example.com/email/cheer.png"');
    const none = render({ kind: 'week_away', name: null, streak: 1, unsubscribeUrl: unsub });
    expect(none.subject).toBe("It's been a week. 5 minutes with Maya today?");
    expect(none.html).toContain('Maya misses you<');
    expect(none.html).toContain('It&#39;s been 7 days since our last chat. Five minutes is enough.');
  });

  it('something new links to the roadmap', () => {
    const e = render({ kind: 'something_new', name: 'Tharindu', unsubscribeUrl: unsub });
    expect(e.subject).toBe('New conversations are waiting for you on Maya');
    expect(e.html).toContain('It&#39;s been two weeks since we last talked. There are new conversations to try, and Maya is ready when you are.');
    expect(e.html).toContain('href="https://app.example.com/roadmap"');
    expect(e.html).toContain('Stop these reminders');
  });
});
