import type { EmailKind, InvoiceRow } from './email-store.js';
import { formatDay } from './invoice-builder.js';
import { cardLabel, colomboDayLabel, formatLkr, type InvoiceHeader } from './invoice-pdf.js';

/**
 * Billing email templates, from the canvas boards EmailPremium, EmailReceipt and EmailBilling.
 * Table layout with inline styles so Gmail and Outlook render it. English, like the invoice.
 * intro_ending and cancelled have no board: their copy is a draft in the same layout.
 */

export type EmailCtx =
  | { kind: 'premium_welcome'; name: string | null; invoice: InvoiceRow }
  | { kind: 'receipt'; name: string | null; invoice: InvoiceRow }
  | { kind: 'payment_failed'; name: string | null; amount: number; triedOn: string }
  | { kind: 'intro_ending'; name: string | null; chargeOn: string; fullPrice: number }
  | { kind: 'cancelled'; name: string | null; endsOn: string }
  /** Sri Lanka: `starter` (and `offer`) with no confirm link. Elsewhere: `confirmUrl`, no plan or offer. */
  | { kind: 'welcome'; name: string | null; starter: string[] | null; offer: WelcomeOffer | null; confirmUrl: string | null }
  | { kind: 'weekly_report'; name: string | null; days: number; minutes: number; xp: number; unsubscribeUrl: string }
  | { kind: 'week_away'; name: string | null; streak: number; unsubscribeUrl: string }
  | { kind: 'something_new'; name: string | null; unsubscribeUrl: string }
  /** Your message from Admin › Notifications, as typed. `link` is an app path, or null for the home screen. */
  | { kind: 'admin_news' | 'admin_offer'; name: string | null; title: string; body: string; link: string | null; unsubscribeUrl: string };

/** The first-time Premium offer, from the plan settings at send time. */
export interface WelcomeOffer {
  percent: number;
  introPrice: number;
  price: number;
  introMonths: number;
  hints: number;
}

export interface SiteInfo {
  webOrigin: string;
  header: InvoiceHeader | null;
}

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

const _kindCheck: Record<EmailKind, true> = {
  premium_welcome: true,
  receipt: true,
  payment_failed: true,
  intro_ending: true,
  cancelled: true,
  welcome: true,
  weekly_report: true,
  week_away: true,
  something_new: true,
  admin_news: true,
  admin_offer: true,
};
void _kindCheck;

export function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

const FONT = "Inter,'Segoe UI',Helvetica,Arial,sans-serif";
const HEAD_FONT = "Outfit,Inter,'Segoe UI',Helvetica,Arial,sans-serif";

// ── Building blocks (each returns [html, text]) ────────────────────────────────────────────
type Part = [string, string];

const heading = (s: string): Part => [
  `<tr><td style="padding:0 0 16px;font-family:${HEAD_FONT};font-weight:700;font-size:26px;line-height:32px;color:#0C1B33">${esc(s)}</td></tr>`,
  s,
];

const para = (s: string, color = '#475569', size = 15): Part => [
  `<tr><td style="padding:0 0 16px;font-family:${FONT};font-size:${size}px;line-height:24px;color:${color}">${esc(s)}</td></tr>`,
  s,
];

const subheading = (s: string): Part => [
  `<tr><td style="padding:6px 0 12px;font-family:${HEAD_FONT};font-weight:700;font-size:16px;color:#0C1B33">${esc(s)}</td></tr>`,
  s,
];

function button(label: string, href: string, color: string): Part {
  return [
    `<tr><td style="padding:0 0 16px"><a href="${esc(href)}" style="display:inline-block;padding:15px 30px;border-radius:16px;background:${color};color:#ffffff;font-family:${HEAD_FONT};font-weight:600;font-size:16px;text-decoration:none">${esc(label)}</a></td></tr>`,
    `${label}: ${href}`,
  ];
}

function checks(lines: string[]): Part {
  const rows = lines
    .map(
      (l) =>
        `<tr><td width="30" valign="top" style="padding:0 0 10px"><span style="display:inline-block;width:20px;height:20px;border-radius:10px;background:#E6EDFF;color:#0D4EFD;font-size:12px;line-height:20px;text-align:center;font-weight:700">&#10003;</span></td><td style="padding:0 0 10px;font-family:${FONT};font-size:14.5px;line-height:21px;color:#0C1B33">${esc(l)}</td></tr>`,
    )
    .join('');
  return [`<tr><td style="padding:0 0 16px"><table role="presentation" cellpadding="0" cellspacing="0" border="0">${rows}</table></td></tr>`, lines.map((l) => `• ${l}`).join('\n')];
}

function facts(rows: [string, string][], total?: string): Part {
  const cell = (k: string, v: string, first: boolean) =>
    `<tr><td style="padding:12px 16px;${first ? '' : 'border-top:1px solid #e2e8f0;'}font-family:${FONT};font-size:14px;color:#64748b">${esc(k)}</td><td align="right" style="padding:12px 16px;${first ? '' : 'border-top:1px solid #e2e8f0;'}font-family:${FONT};font-size:14px;font-weight:600;color:#0f172a">${esc(v)}</td></tr>`;
  let html = rows.map(([k, v], i) => cell(k, v, i === 0)).join('');
  if (total) {
    html += `<tr><td style="padding:14px 16px;border-top:1px solid #e2e8f0;background:#F8FAFC;font-family:${FONT};font-size:14px;font-weight:700;color:#0f172a">Total paid</td><td align="right" style="padding:14px 16px;border-top:1px solid #e2e8f0;background:#F8FAFC;font-family:${HEAD_FONT};font-size:16px;font-weight:700;color:#0D4EFD">${esc(total)}</td></tr>`;
  }
  const text = rows.map(([k, v]) => `${k}: ${v}`).concat(total ? [`Total paid: ${total}`] : []).join('\n');
  return [
    `<tr><td style="padding:0 0 16px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid #e2e8f0;border-radius:16px;border-collapse:separate">${html}</table></td></tr>`,
    text,
  ];
}

function pdfChip(filename: string): Part {
  return [
    `<tr><td style="padding:0 0 16px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid #e2e8f0;border-radius:14px;border-collapse:separate"><tr><td width="48" style="padding:12px 0 12px 14px"><span style="display:inline-block;width:36px;height:44px;border-radius:6px;background:#FEF2F2;border:1px solid #FECACA;font-family:${FONT};font-weight:800;font-size:9px;line-height:70px;text-align:center;color:#DC2626">PDF</span></td><td style="padding:12px 14px 12px 0;font-family:${FONT}"><div style="font-weight:600;font-size:14px;color:#0f172a">${esc(filename)}</div><div style="font-size:12px;color:#64748b">Attached to this email</div></td></tr></table></td></tr>`,
    `Attached: ${filename}`,
  ];
}

function badge(label: string): Part {
  return [
    `<tr><td style="padding:0 0 16px"><span style="display:inline-block;padding:3px 10px;border-radius:999px;background:#FEF2F2;border:1px solid #FECACA;font-family:${FONT};font-weight:700;font-size:12px;color:#DC2626">&#9679; ${esc(label)}</span></td></tr>`,
    label,
  ];
}

function linkLine(before: string, label: string, href: string): Part {
  return [
    `<tr><td style="padding:0;font-family:${FONT};font-size:14px;color:#64748b">${esc(before)} <a href="${esc(href)}" style="color:#0D4EFD;font-weight:600;text-decoration:none">${esc(label)}</a></td></tr>`,
    `${before} ${label}: ${href}`,
  ];
}

const FOOT_LINK = 'color:#0D4EFD;font-weight:600;text-decoration:none';

/** A footer line: plain text followed by links, e.g. "You get this every Sunday. Stop · Manage". */
function footLine(text: string, links: [string, string][] = []): Part {
  const html = [esc(text), links.map(([l, href]) => `<a href="${esc(href)}" style="${FOOT_LINK}">${esc(l)}</a>`).join(' &middot; ')].filter(Boolean).join(' ');
  const plain = [text, ...links.map(([l, href]) => `${l}: ${href}`)].join('\n');
  return [html, plain];
}

function shell(site: SiteInfo, hero: { image: string; height: number }, parts: Part[], footer: (string | Part)[]): { html: string; text: string } {
  const company = site.header ? `${site.header.companyName}, ${site.header.postalAddress}` : null;
  const footParts: Part[] = (company ? [...footer, company] : footer).map((f) => (typeof f === 'string' ? [esc(f), f] : f));
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>SpeakwithMaya</title></head>
<body style="margin:0;padding:0;background:#F6F7FC">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#F6F7FC"><tr><td align="center" style="padding:36px 16px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px">
<tr><td style="padding:0 8px 18px;font-family:${HEAD_FONT};font-weight:800;font-size:22px;color:#0f172a">Speakwith<span style="color:#0052FF">Maya</span></td></tr>
<tr><td style="background:#ffffff;border:1px solid #e2e8f0;border-radius:24px;overflow:hidden">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr><td align="center" valign="bottom" style="background:#EFF6FF;border-radius:24px 24px 0 0;padding-top:16px;line-height:0"><img src="${esc(`${site.webOrigin}/email/${hero.image}`)}" alt="" height="${hero.height}" style="display:block;height:${hero.height}px;width:auto;border:0"></td></tr>
<tr><td style="padding:32px 36px 36px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
${parts.map((p) => p[0]).join('\n')}
</table></td></tr>
</table></td></tr>
${footParts.map(([h], i) => `<tr><td style="padding:${i === 0 ? '22px' : '8px'} 8px 0;font-family:${FONT};font-size:12.5px;line-height:19px;color:#64748b">${h}</td></tr>`).join('\n')}
</table>
</td></tr></table>
</body></html>`;
  const text = [...parts.map((p) => p[1]), '', ...footParts.map((f) => f[1])].join('\n\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
  return { html, text };
}

/** Whole rupees for offers: "LKR 2,880". */
const lkr = (n: number) => `LKR ${Math.round(n).toLocaleString('en-US')}`;

function offerBox(o: WelcomeOffer): Part {
  const title = `${o.percent}% off Premium`;
  const months = o.introMonths === 1 ? 'your first month' : `your first ${o.introMonths} months`;
  const line1 = `${lkr(o.introPrice)} a month for ${months}, then ${lkr(o.price)}.`;
  const line2 = `Unlimited talk time, every roadmap level and ${o.hints} hints a month.`;
  return [
    `<tr><td style="padding:4px 0 20px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#EEF3FF;border:1px solid #C7D7FE;border-radius:18px;border-collapse:separate"><tr><td style="padding:18px 20px">
<span style="display:inline-block;padding:3px 10px;border-radius:999px;background:#0D4EFD;font-family:${FONT};font-weight:700;font-size:12px;color:#ffffff">${esc(title)}</span>
<div style="padding-top:10px;font-family:${HEAD_FONT};font-weight:700;font-size:18px;line-height:25px;color:#0C1B33">${esc(line1)}</div>
<div style="padding-top:4px;font-family:${FONT};font-size:14px;line-height:21px;color:#475569">${esc(line2)}</div>
</td></tr></table></td></tr>`,
    `${title}\n${line1}\n${line2}`,
  ];
}

function tiles(items: [string, string][]): Part {
  const cells = items
    .map(
      ([value, label]) =>
        `<td valign="top" style="padding:14px 16px;border-radius:16px;background:#F8FAFC;border:1px solid #e2e8f0"><div style="font-family:${HEAD_FONT};font-weight:800;font-size:26px;color:#0f172a">${esc(value)}</div><div style="font-family:${FONT};font-size:12.5px;color:#64748b">${esc(label)}</div></td>`,
    )
    .join('<td width="10" style="font-size:0">&nbsp;</td>');
  return [
    `<tr><td style="padding:0 0 16px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:separate"><tr>${cells}</tr></table></td></tr>`,
    items.map(([v, l]) => `${v} ${l}`).join(' | '),
  ];
}

function receiptRows(inv: InvoiceRow): Part {
  const item = inv.items[0];
  const rows: [string, string][] = [
    ['Receipt no.', inv.invoiceNo],
    ['Date', colomboDayLabel(inv.paidAt)],
    ['Item', item?.label ?? ''],
  ];
  if (item?.period) rows.push(['Period', item.period]);
  rows.push(['Paid with', cardLabel(inv)]);
  if (inv.nextPayment) rows.push(['Next payment', formatDay(inv.nextPayment)]);
  return facts(rows, formatLkr(inv.amount));
}

const BILLING_LINE = 'This is a billing email about your account, so it is always sent.';

export function renderEmail(ctx: EmailCtx, site: SiteInfo): RenderedEmail {
  const origin = site.webOrigin.replace(/\/+$/, '');
  const s: SiteInfo = { ...site, webOrigin: origin };
  const support = site.header?.supportEmail;

  switch (ctx.kind) {
    case 'premium_welcome': {
      const title = ctx.name ? `You're on Premium, ${ctx.name}! 🎉` : `You're on Premium! 🎉`;
      const { html, text } = shell(
        s,
        { image: 'celebrate.png', height: 204 },
        [
          heading(title),
          para('Thank you. Your Premium plan is active now, so you can go straight back to practising.'),
          checks(['Unlimited talk time with Maya', 'All conversations unlocked, including Workplace, Travel and IELTS', 'A fresh set of hints every month']),
          button('Start practising', `${origin}/dashboard`, '#0D4EFD'),
          subheading('Your receipt'),
          receiptRows(ctx.invoice),
          pdfChip(`Invoice-${ctx.invoice.invoiceNo}.pdf`),
        ],
        [`${BILLING_LINE} Your PDF invoice is attached. To stop renewing, go to Account › Plan in the app.`],
      );
      return { subject: "You're on Premium 🎉 Your receipt is inside", html, text };
    }
    case 'receipt': {
      const parts: Part[] = [
        heading('Payment received'),
        para(ctx.name ? `Thanks, ${ctx.name}. Here's your receipt for this payment.` : `Thanks. Here's your receipt for this payment.`),
        receiptRows(ctx.invoice),
        pdfChip(`Invoice-${ctx.invoice.invoiceNo}.pdf`),
      ];
      if (support) parts.push(linkLine('Something wrong with this payment?', 'Contact us', `mailto:${support}`));
      const { html, text } = shell(s, { image: 'thumb.png', height: 154 }, parts, [`${BILLING_LINE} Your PDF invoice is attached.`]);
      return { subject: `Your Maya receipt: ${formatLkr(ctx.invoice.amount)} (${ctx.invoice.invoiceNo})`, html, text };
    }
    case 'payment_failed': {
      const { html, text } = shell(
        s,
        { image: 'payment.png', height: 184 },
        [
          badge('Payment failed'),
          heading("We couldn't renew your Premium"),
          para('Your bank declined the payment for your Premium plan. Pay now to keep practising without a break.'),
          facts([
            ['Plan', 'Premium, monthly'],
            ['Amount', formatLkr(ctx.amount)],
            ['Tried on', formatDay(ctx.triedOn)],
          ]),
          button('Pay now', `${origin}/account`, '#EF4444'),
          linkLine('Card changed?', 'Update your card', `${origin}/account`),
        ],
        [BILLING_LINE],
      );
      return { subject: "Your Premium payment didn't go through", html, text };
    }
    case 'intro_ending': {
      const day = formatDay(ctx.chargeOn);
      const { html, text } = shell(
        s,
        { image: 'thumb.png', height: 154 },
        [
          heading('Your intro price ends soon'),
          para(`From ${day}, Premium is ${formatLkr(ctx.fullPrice)} a month. You don't need to do anything to keep practising.`),
          button('See my plan', `${origin}/account`, '#0D4EFD'),
        ],
        [`${BILLING_LINE} To stop renewing, go to Account › Plan in the app.`],
      );
      return { subject: `Your Premium intro price ends on ${day}`, html, text };
    }
    case 'cancelled': {
      const day = formatDay(ctx.endsOn);
      const { html, text } = shell(
        s,
        { image: 'thumb.png', height: 154 },
        [
          heading('Your Premium is cancelled'),
          para(`You keep Premium until ${day}. After that you're on Starter, and you can still practise with Maya every day.`),
          button('See my plan', `${origin}/account`, '#0D4EFD'),
        ],
        [BILLING_LINE],
      );
      return { subject: `Your Premium is cancelled. You have it until ${day}`, html, text };
    }
    case 'welcome': {
      const { html, text } = shell(
        s,
        { image: 'waving.png', height: 204 },
        [
          heading(ctx.name ? `Welcome to Maya, ${ctx.name}! 👋` : 'Welcome to Maya! 👋'),
          para("I'm Maya, your English speaking partner. We'll chat about everyday things, like ordering food or a job interview, and I'll help you sound more natural as we go."),
          ...(ctx.confirmUrl
            ? [
                para('First, please confirm this is your email. Then I can send you your weekly progress.'),
                button('Confirm my email', ctx.confirmUrl, '#0D4EFD'),
                linkLine('Ready to talk?', 'Start your first chat', `${origin}/dashboard`),
              ]
            : ctx.starter
            ? [
                para("You're on the free Starter plan. Here's what you get:"),
                checks(ctx.starter),
                ...(ctx.offer ? [offerBox(ctx.offer)] : []),
                button('Get Premium', `${origin}/upgrade`, '#0D4EFD'),
                linkLine('Ready to talk?', 'Start your first chat', `${origin}/dashboard`),
              ]
            : [button('Start practising', `${origin}/dashboard`, '#0D4EFD')]),
        ],
        ["You're getting this because you signed up for SpeakwithMaya with this address. Didn't sign up? Ignore this email and nothing more will be sent."],
      );
      const subject = ctx.confirmUrl
        ? 'Welcome to Maya 👋 Please confirm your email'
        : !ctx.starter
        ? 'Welcome to Maya 👋'
        : ctx.offer
          ? `Welcome to Maya 👋 Here's ${ctx.offer.percent}% off Premium`
          : "Welcome to Maya 👋 Here's what your Starter plan includes";
      return { subject, html, text };
    }
    case 'weekly_report': {
      const dayWord = ctx.days === 1 ? '1 day' : `${ctx.days} days`;
      const tileItems: [string, string][] = [
        [String(ctx.days), 'days practised'],
        [String(ctx.minutes), 'minutes talking'],
      ];
      if (ctx.xp > 0) tileItems.push([`+${ctx.xp}`, 'XP earned']);
      const { html, text } = shell(
        s,
        { image: 'thumb.png', height: 184 },
        [
          heading('Your week with Maya'),
          para(ctx.name ? `You practised on ${dayWord} this week, ${ctx.name}. That's how habits are built.` : `You practised on ${dayWord} this week. That's how habits are built.`),
          tiles(tileItems),
          button('Keep it going', `${origin}/dashboard`, '#0D4EFD'),
        ],
        [footLine('You get this every Sunday.', [['Stop weekly reports', ctx.unsubscribeUrl], ['Manage emails', `${origin}/account`]])],
      );
      const minuteWord = ctx.minutes === 1 ? '1 minute' : `${ctx.minutes} minutes`;
      return { subject: `Your week with Maya: ${dayWord} and ${minuteWord} of English`, html, text };
    }
    case 'week_away': {
      const streak = ctx.streak >= 2 ? ` Your ${ctx.streak}-day streak is waiting to start again, and five minutes is enough.` : ' Five minutes is enough.';
      const { html, text } = shell(
        s,
        { image: 'cheer.png', height: 204 },
        [
          heading(ctx.name ? `Maya misses you, ${ctx.name}` : 'Maya misses you'),
          para(`It's been 7 days since our last chat.${streak}`),
          button('Start a 5-minute chat', `${origin}/dashboard`, '#0D4EFD'),
        ],
        [footLine('You get this when you have been away for a while.', [['Stop these reminders', ctx.unsubscribeUrl], ['Manage emails', `${origin}/account`]])],
      );
      return { subject: ctx.name ? `${ctx.name}, it's been a week. 5 minutes with Maya today?` : "It's been a week. 5 minutes with Maya today?", html, text };
    }
    case 'something_new': {
      const { html, text } = shell(
        s,
        { image: 'cheer.png', height: 204 },
        [
          heading('New conversations are waiting'),
          para("It's been two weeks since we last talked. There are new conversations to try, and Maya is ready when you are."),
          button("See what's new", `${origin}/roadmap`, '#0D4EFD'),
        ],
        [footLine('You get this when you have been away for a while.', [['Stop these reminders', ctx.unsubscribeUrl], ['Manage emails', `${origin}/account`]])],
      );
      return { subject: 'New conversations are waiting for you on Maya', html, text };
    }
    case 'admin_news':
    case 'admin_offer': {
      const path = ctx.link && ctx.link.startsWith('/') ? ctx.link : '/dashboard';
      const { html, text } = shell(
        s,
        { image: ctx.kind === 'admin_offer' ? 'celebrate.png' : 'waving.png', height: 204 },
        [
          heading(ctx.title),
          ...ctx.body.split(/\n+/).map((line) => line.trim()).filter(Boolean).map((line) => para(line)),
          button('Open Maya', `${origin}${path}`, '#0D4EFD'),
        ],
        [footLine('You get this because you get news and offers from Maya.', [['Stop news and offers', ctx.unsubscribeUrl], ['Manage emails', `${origin}/account`]])],
      );
      return { subject: ctx.title, html, text };
    }
  }
}
