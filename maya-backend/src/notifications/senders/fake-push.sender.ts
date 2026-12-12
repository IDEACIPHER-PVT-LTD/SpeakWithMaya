import { Logger } from '@nestjs/common';
import type { DeviceResult, PushMessage, PushSender } from './push-sender.js';

/**
 * Default sender: records pushes in memory and logs a count, never contacts Firebase.
 * Real sending needs NOTIFICATIONS_SENDER=fcm.
 */
export class FakePushSender implements PushSender {
  private readonly logger = new Logger('FakePushSender');
  readonly sent: { tokens: string[]; msg: PushMessage }[] = [];

  async send(tokens: string[], msg: PushMessage): Promise<DeviceResult[]> {
    this.sent.push({ tokens, msg });
    this.logger.log(`[fake] push to ${tokens.length} device(s), link=${msg.link}`);
    return tokens.map((token) => ({ token, ok: true, dead: false }));
  }
}
