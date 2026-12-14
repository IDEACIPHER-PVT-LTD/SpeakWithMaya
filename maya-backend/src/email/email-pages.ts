import type { EmailCategory } from './email-store.js';
import { esc } from './templates.js';

/**
 * Pages opened from links in emails (served by the API, no sign-in). Same look as the emails:
 * the SpeakwithMaya wordmark, a white card with a Maya picture, blue buttons. Copy is draft English.
 */

export const CATEGORY_INFO: Record<EmailCategory, { name: string; what: string }> = {
  progress: { name: 'weekly reports', what: 'your progress email every Sunday' },
  reminders: { name: 'reminder emails', what: 'emails when you’ve been away for a while' },
  news: { name: 'news and offer emails', what: 'news and offers from Maya' },
};

export const ALL_CATEGORIES: EmailCategory[] = ['progress', 'reminders', 'news'];

const names = (cats: EmailCategory[], joiner: 'and' | 'or') => {
  const n = cats.map((c) => CATEGORY_INFO[c].name);
  return n.length > 1 ? `${n.slice(0, -1).join(', ')} ${joiner} ${n[n.length - 1]}` : (n[0] ?? '');
};
const ACCOUNT_LINE = 'Receipts and emails about your account still come.';

export interface PageSite {
  webOrigin: string;
}

export interface Page {
  status: number;
  html: string;
}

const CSS = `
*{box-sizing:border-box}
body{margin:0;min-height:100vh;background:#F6F7FC;color:#0C1B33;font-family:Inter,"Segoe UI",Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased}
.wrap{max-width:520px;margin:0 auto;padding:36px 16px 48px}
.brand{display:block;padding:0 8px 18px;font-family:Outfit,Inter,"Segoe UI",Helvetica,Arial,sans-serif;font-weight:800;font-size:22px;color:#0f172a;text-decoration:none}
.brand span{color:#0052FF}
.card{background:#fff;border:1px solid #e2e8f0;border-radius:24px;overflow:hidden}
.hero{background:#EFF6FF;padding-top:16px;text-align:center;line-height:0}
.hero img{height:168px;width:auto}
.body{padding:28px 28px 30px}
h1{margin:0 0 12px;font-family:Outfit,Inter,"Segoe UI",Helvetica,Arial,sans-serif;font-weight:700;font-size:26px;line-height:32px}
p{margin:0 0 16px;font-size:15px;line-height:24px;color:#475569}
.check{display:flex;gap:12px;align-items:flex-start;margin:0 0 20px;padding:14px 16px;border:1px solid #e2e8f0;border-radius:16px;background:#F8FAFC;font-size:14.5px;line-height:21px;cursor:pointer}
.check input{width:20px;height:20px;margin:0;accent-color:#0D4EFD;flex:none}
.actions{display:flex;flex-wrap:wrap;gap:12px 20px;align-items:center}
.btn{display:inline-block;border:0;border-radius:16px;padding:15px 30px;background:#0D4EFD;color:#fff;font:600 16px Outfit,Inter,"Segoe UI",Helvetica,Arial,sans-serif;text-decoration:none;cursor:pointer}
.btn.secondary{background:#E6EDFF;color:#0D4EFD}
.link{color:#0D4EFD;font-weight:600;font-size:15px;text-decoration:none}
.btn:focus-visible,.link:focus-visible,.check input:focus-visible{outline:3px solid #0C1B33;outline-offset:3px}
.foot{padding:22px 8px 0;font-size:12.5px;line-height:19px;color:#64748b}
@media (max-width:420px){.body{padding:24px 20px 26px}h1{font-size:23px;line-height:29px}.btn{width:100%;text-align:center}}
`;

function page(site: PageSite, status: number, o: { image: string; title: string; paras: string[]; content?: string; foot?: string }): Page {
  const origin = site.webOrigin.replace(/\/+$/, '');
  const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>${esc(o.title)} · SpeakwithMaya</title><style>${CSS}</style></head>
<body><main class="wrap">
<a class="brand" href="${esc(origin)}">Speakwith<span>Maya</span></a>
<div class="card"><div class="hero"><img src="${esc(`${origin}/email/${o.image}`)}" alt="" height="168"></div>
<div class="body"><h1>${esc(o.title)}</h1>${o.paras.map((t) => `<p>${esc(t)}</p>`).join('')}${o.content ?? ''}</div></div>
${o.foot ? `<p class="foot">${esc(o.foot)}</p>` : ''}
</main></body></html>`;
  return { status, html };
}

const openMaya = (site: PageSite, cls = 'btn') => `<a class="${cls}" href="${esc(site.webOrigin.replace(/\/+$/, ''))}/dashboard">Open Maya</a>`;
const formAction = (token: string) => `/v1/email/unsubscribe?token=${encodeURIComponent(token)}`;

/** GET: asks first, so a mail scanner opening the link changes nothing. */
export function unsubscribeAskPage(site: PageSite, token: string, category: EmailCategory): Page {
  const others = ALL_CATEGORIES.filter((c) => c !== category);
  const name = CATEGORY_INFO[category].name;
  const content = `<form method="post" action="${esc(formAction(token))}">
<label class="check"><input type="checkbox" name="also" value="1"><span>Also stop ${esc(names(others, 'and'))}</span></label>
<div class="actions"><button class="btn" type="submit">Unsubscribe</button><a class="link" href="${esc(site.webOrigin.replace(/\/+$/, ''))}/dashboard">Keep getting them</a></div>
</form>`;
  return page(site, 200, {
    image: 'waving.png',
    title: `Stop ${name}?`,
    paras: [`You’ll stop getting ${CATEGORY_INFO[category].what}. ${ACCOUNT_LINE}`],
    content,
  });
}

/** POST: done, with a way back in case it was a mistake. */
export function unsubscribedPage(site: PageSite, token: string, categories: EmailCategory[]): Page {
  const content = `<form method="post" action="${esc(formAction(token))}">
<input type="hidden" name="action" value="resubscribe"><input type="hidden" name="categories" value="${esc(categories.join(','))}">
<div class="actions">${openMaya(site)}<button class="btn secondary" type="submit">Subscribe again</button></div>
</form>`;
  return page(site, 200, {
    image: 'thumb.png',
    title: 'You’re unsubscribed',
    paras: [`You won’t get ${names(categories, 'or')} any more. ${ACCOUNT_LINE}`, 'Unsubscribed by mistake? Tap Subscribe again.'],
    content,
  });
}

export function resubscribedPage(site: PageSite, categories: EmailCategory[]): Page {
  return page(site, 200, {
    image: 'cheer.png',
    title: 'You’re subscribed again',
    paras: [`You’ll get ${names(categories, 'and')} again. See you in your inbox!`],
    content: `<div class="actions">${openMaya(site)}</div>`,
  });
}

export function badLinkPage(site: PageSite, kind: 'unsubscribe' | 'confirm'): Page {
  return page(site, 400, {
    image: 'payment.png',
    title: kind === 'confirm' ? 'This link has expired or isn’t valid' : 'This link isn’t valid',
    paras: [
      kind === 'confirm'
        ? 'Open the latest email from Maya, or change your email in the app to get a new link.'
        : 'It may be broken or cut short. Try the link in the email again, or open Maya and go to Account to manage your emails.',
    ],
    content: `<div class="actions">${openMaya(site)}</div>`,
  });
}

export function confirmedPage(site: PageSite): Page {
  return page(site, 200, {
    image: 'celebrate.png',
    title: 'Your email is confirmed',
    paras: ['Thanks! Maya can now send you your weekly report and the occasional reminder.'],
    content: `<div class="actions">${openMaya(site)}</div>`,
  });
}
