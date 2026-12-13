import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { EmailMessage, EmailSender, SendResult } from './email-sender.js';

/**
 * Default sender: sends nothing. Keeps every message in `sent`, and outside production writes the
 * HTML and attachments to `.tmp/emails/` so they can be opened in a browser.
 */
export class FakeEmailSender implements EmailSender {
  readonly sent: EmailMessage[] = [];

  constructor(private readonly dir: string | null = null) {}

  async send(msg: EmailMessage): Promise<SendResult> {
    this.sent.push(msg);
    if (this.dir) {
      const base = msg.idempotencyKey.replace(/[^A-Za-z0-9._-]+/g, '_');
      try {
        await mkdir(this.dir, { recursive: true });
        await writeFile(join(this.dir, `${base}.html`), msg.html);
        for (const a of msg.attachments ?? []) await writeFile(join(this.dir, `${base}-${a.filename}`), a.content);
      } catch {
        /* writing the preview is best effort */
      }
    }
    return { ok: true, id: `fake-${this.sent.length}` };
  }
}
