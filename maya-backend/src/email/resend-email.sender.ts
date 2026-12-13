import type { EmailMessage, EmailSender, SendResult } from './email-sender.js';

const ENDPOINT = 'https://api.resend.com/emails';
const USER_AGENT = 'maya-backend/1.0';

/** Sends through Resend's HTTP API (docs/facts.md, "Resend HTTP API"). */
export class ResendEmailSender implements EmailSender {
  constructor(
    private readonly apiKey: string,
    private readonly from: string,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  async send(msg: EmailMessage): Promise<SendResult> {
    const body: Record<string, unknown> = {
      from: this.from,
      to: [msg.to],
      subject: msg.subject,
      html: msg.html,
      text: msg.text,
    };
    if (msg.headers && Object.keys(msg.headers).length) body.headers = msg.headers;
    if (msg.attachments?.length) {
      body.attachments = msg.attachments.map((a) => ({ filename: a.filename, content: a.content.toString('base64') }));
    }

    let res: Response;
    try {
      res = await this.fetchFn(ENDPOINT, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
          'User-Agent': USER_AGENT,
          'Idempotency-Key': msg.idempotencyKey,
        },
        body: JSON.stringify(body),
      });
    } catch (err) {
      return { ok: false, retry: 'later', error: err instanceof Error ? err.message : String(err) };
    }

    const text = await res.text().catch(() => '');
    let json: { id?: string; name?: string; message?: string } = {};
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      /* non-JSON body, e.g. a gateway error page */
    }

    if (res.ok && json.id) return { ok: true, id: json.id };

    const name = json.name ?? 'unknown_error';
    const error = `${res.status} ${name}: ${json.message ?? text.slice(0, 200)}`;

    if (res.status === 429) {
      if (name === 'daily_quota_exceeded' || name === 'monthly_quota_exceeded') return { ok: false, retry: 'tomorrow', notSent: true, error };
      const retryAfter = Number(res.headers.get('retry-after'));
      return Number.isFinite(retryAfter) && retryAfter > 0
        ? { ok: false, retry: 'later', retryAfterSeconds: retryAfter, notSent: true, error }
        : { ok: false, retry: 'later', notSent: true, error };
    }
    if (res.status === 409 && name === 'concurrent_idempotent_requests') return { ok: false, retry: 'later', error };
    if (res.status >= 500 || res.ok) return { ok: false, retry: 'later', error };
    return { ok: false, retry: 'never', error };
  }
}
