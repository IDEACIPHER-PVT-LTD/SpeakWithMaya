import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ISmsGatewayProvider, SmsDeliveryResult } from './sms-gateway.interface.js';

const DEMO_SENDER_ID = 'SMSAPI Demo';
const NOT_CONFIGURED: SmsDeliveryResult = { success: false, error: 'SMS not configured' };

@Injectable()
export class SmsApiLkProvider implements ISmsGatewayProvider {
  private readonly logger = new Logger(SmsApiLkProvider.name);
  private readonly apiEndpoint = 'https://dashboard.smsapi.lk/api/v3/sms/send';
  private readonly apiToken: string | null;
  private readonly senderId: string;

  constructor(@Optional() config?: ConfigService) {
    const read = (key: string) => (config ? config.get<string>(key) : process.env[key])?.trim() || null;
    this.apiToken = read('SMSAPI_LK_TOKEN');
    // The sender ID is not a secret. Without one, use the account's approved
    // demo mask, which the retry below already falls back to.
    this.senderId = read('SMSAPI_LK_SENDER_ID') ?? DEMO_SENDER_ID;
    if (!this.apiToken) {
      this.logger.error(
        '[SMSAPI.LK] SMSAPI_LK_TOKEN is not set: SMS sending is disabled and every send will fail with "SMS not configured".',
      );
    }
  }

  /**
   * Normalizes phone number into standard international format without '+'
   * e.g., '+94784508121' -> '94784508121', '0784508121' -> '94784508121'
   */
  private formatRecipient(phoneNumber: string): string {
    let cleaned = phoneNumber.replace(/[\s\-\(\)\+]/g, '');
    if (cleaned.startsWith('0') && cleaned.length === 10) {
      cleaned = '94' + cleaned.slice(1);
    }
    return cleaned;
  }

  async sendOtp(phoneNumber: string, code: string, customMessage?: string): Promise<SmsDeliveryResult> {
    if (!this.apiToken) return { ...NOT_CONFIGURED };
    const recipient = this.formatRecipient(phoneNumber);
    let message = customMessage
      ? customMessage.replace(/\{CODE\}/gi, code).replace(/\{OTP\}/gi, code)
      : `Your Maya AI English Coach verification code is: ${code}. Valid for 5 minutes. Do not share this code.`;

    if (!message.includes(code)) {
      message = `${message} (Code: ${code})`;
    }

    // Always log in terminal for instant dev inspection
    this.logger.log(
      `\n===============================================\n` +
      `[SMSAPI.LK DISPATCH]\n` +
      `Recipient : ${recipient} (raw: ${phoneNumber})\n` +
      `Sender ID : ${this.senderId}\n` +
      `Code      : ${code}\n` +
      `===============================================`,
    );

    try {
      const headers = {
        Authorization: `Bearer ${this.apiToken}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      };

      const response = await fetch(this.apiEndpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          recipient,
          sender_id: this.senderId,
          type: 'plain',
          message,
        }),
      });

      const data = await response.json().catch(() => null);

      if (response.ok && data?.status === 'success') {
        const msgId = typeof data.data === 'object' ? data.data?.uid || data.data?.id : String(data.data || '');
        this.logger.log(`[SMSAPI.LK] ✅ SMS delivered successfully to ${recipient} using '${this.senderId}'. MsgId: ${msgId}`);
        return {
          success: true,
          messageId: msgId,
        };
      }

      this.logger.warn(`[SMSAPI.LK] ⚠️ Sender ID '${this.senderId}' rejected by gateway (Status ${response.status}: ${data?.message || 'Failed'}). Mask may not be approved yet by telecom operators.`);

      // Automatic fallback: If custom sender ID is not yet approved by TRCSL/telecom operators,
      // fallback to the approved account mask 'SMSAPI Demo' so the user receives their OTP immediately!
      if (this.senderId !== DEMO_SENDER_ID) {
        this.logger.log(`[SMSAPI.LK] 🔄 Auto-retrying delivery with approved account sender ID 'SMSAPI Demo'...`);
        const fallbackRes = await fetch(this.apiEndpoint, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            recipient,
            sender_id: 'SMSAPI Demo',
            type: 'plain',
            message,
          }),
        });

        const fallbackData = await fallbackRes.json().catch(() => null);
        if (fallbackRes.ok && fallbackData?.status === 'success') {
          const msgId = typeof fallbackData.data === 'object' ? fallbackData.data?.uid || fallbackData.data?.id : String(fallbackData.data || '');
          this.logger.log(`[SMSAPI.LK] ✅ SMS delivered successfully to ${recipient} via fallback sender ID 'SMSAPI Demo'. MsgId: ${msgId}`);
          return {
            success: true,
            messageId: msgId,
          };
        }
      }

      return {
        success: false,
        error: data?.message || `HTTP ${response.status}`,
      };
    } catch (err: any) {
      this.logger.error(`[SMSAPI.LK] ❌ Failed to send SMS via SMSAPI.LK: ${err.message}`);
      return {
        success: false,
        error: err.message,
      };
    }
  }

  /**
   * Dispatches a direct marketing, announcement, or maintenance notification SMS.
   */
  async sendRawMessage(phoneNumber: string, message: string): Promise<SmsDeliveryResult> {
    if (!this.apiToken) return { ...NOT_CONFIGURED };
    const recipient = this.formatRecipient(phoneNumber);
    if (!recipient || recipient.length < 9) {
      return { success: false, error: 'Invalid recipient phone number' };
    }

    try {
      const headers = {
        Authorization: `Bearer ${this.apiToken}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      };

      const response = await fetch(this.apiEndpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          recipient,
          sender_id: this.senderId,
          type: 'plain',
          message,
        }),
      });

      const data = await response.json().catch(() => null);

      if (response.ok && data?.status === 'success') {
        const msgId = typeof data.data === 'object' ? data.data?.uid || data.data?.id : String(data.data || '');
        this.logger.log(`[SMSAPI.LK BROADCAST] ✅ Delivered to ${recipient}. MsgId: ${msgId}`);
        return { success: true, messageId: msgId };
      }

      // Retry with SMSAPI Demo fallback if custom senderId rejected
      if (this.senderId !== DEMO_SENDER_ID) {
        const fallbackRes = await fetch(this.apiEndpoint, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            recipient,
            sender_id: 'SMSAPI Demo',
            type: 'plain',
            message,
          }),
        });

        const fallbackData = await fallbackRes.json().catch(() => null);
        if (fallbackRes.ok && fallbackData?.status === 'success') {
          const msgId = typeof fallbackData.data === 'object' ? fallbackData.data?.uid || fallbackData.data?.id : String(fallbackData.data || '');
          this.logger.log(`[SMSAPI.LK BROADCAST] ✅ Delivered to ${recipient} via fallback. MsgId: ${msgId}`);
          return { success: true, messageId: msgId };
        }
      }

      return {
        success: false,
        error: data?.message || `HTTP ${response.status}`,
      };
    } catch (err: any) {
      this.logger.error(`[SMSAPI.LK BROADCAST] ❌ Error delivering to ${recipient}: ${err.message}`);
      return { success: false, error: err.message };
    }
  }
}
