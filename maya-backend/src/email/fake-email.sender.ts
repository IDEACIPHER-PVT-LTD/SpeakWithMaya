import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { EmailMessage, EmailSender, SendResult } from './email-sender.js';

/**
 * Default sender: sends nothing. Keeps every message in `sent`. With a preview folder
 * (EMAIL_PREVIEW=on) it also writes the HTML and attachments there to open in a browser.
 */
export class FakeEmailSender implements EmailSender {
  readonly sent: EmailMessage[] = [];

  constructor(readonly previewDir: string | null = null) {}

  async send(msg: EmailMessage): Promise<SendResult> {
    this.sent.push(msg);
    if (this.previewDir) {
      const base = msg.idempotencyKey.replace(/[^A-Za-z0-9._-]+/g, '_');
      try {
        await mkdir(this.previewDir, { recursive: true });
        await writeFile(join(this.previewDir, `${base}.html`), msg.html);
        for (const a of msg.attachments ?? []) await writeFile(join(this.previewDir, `${base}-${a.filename}`), a.content);
      } catch {
        /* writing the preview is best effort */
      }
    }
    return { ok: true, id: `fake-${this.sent.length}` };
  }
}
