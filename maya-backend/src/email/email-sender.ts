/** A file attached to an email, e.g. the PDF invoice. */
export interface EmailAttachment {
  filename: string;
  content: Buffer;
}

/** One email to one address. `idempotencyKey` stops the provider sending the same email twice. */
export interface EmailMessage {
  /** "Name <address>": which of Maya's addresses it comes from (email-from.ts). */
  from: string;
  to: string;
  subject: string;
  html: string;
  text: string;
  idempotencyKey: string;
  headers?: Record<string, string>;
  attachments?: EmailAttachment[];
}

/**
 * `later`: try again soon (rate limit, provider down, network).
 * `tomorrow`: the daily or monthly quota is used up.
 * `never`: the request itself is wrong (bad key, unverified domain, invalid field).
 * `notSent`: the provider definitely refused this request (429), so a retry may use a new
 * idempotency key. Without it (network error, 5xx) the email may have gone out: keep the key.
 */
export type SendResult =
  | { ok: true; id: string }
  | { ok: false; retry: 'later' | 'tomorrow' | 'never'; retryAfterSeconds?: number; notSent?: true; error: string };

export interface EmailSender {
  send(msg: EmailMessage): Promise<SendResult>;
}

export const EMAIL_SENDER = Symbol('EMAIL_SENDER');
