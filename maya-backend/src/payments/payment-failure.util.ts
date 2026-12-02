export const MAX_SUBSCRIPTION_RETRIES = 4;

/**
 * Maps PayHere / bank error messages into a clear, user-friendly explanation
 * (never exposing internal stack traces or sensitive token data).
 */
export function formatPaymentFailureReason(rawError?: string | null, gatewayData?: any): string {
  const msg = String(
    rawError ||
      gatewayData?.msg ||
      gatewayData?.data?.status_message ||
      gatewayData?.status_message ||
      '',
  )
    .trim()
    .toLowerCase();

  if (!msg) {
    return 'Automatic card deduction failed due to insufficient balance or a bank decline.';
  }

  if (
    msg.includes('insufficient') ||
    msg.includes('low balance') ||
    msg.includes('balance') ||
    msg.includes('funds') ||
    msg.includes('exceed') ||
    msg.includes('limit')
  ) {
    return 'Insufficient balance or card limit exceeded.';
  }

  if (msg.includes('expired') || msg.includes('expiry')) {
    return 'Your saved card has expired. Please update your card.';
  }

  if (
    msg.includes('3ds') ||
    msg.includes('authentication') ||
    msg.includes('otp') ||
    msg.includes('verify')
  ) {
    return 'Bank verification required. Please pay now or update your card.';
  }

  if (
    msg.includes('declined') ||
    msg.includes('do not honor') ||
    msg.includes('not honored') ||
    msg.includes('restricted') ||
    msg.includes('blocked') ||
    msg.includes('lost') ||
    msg.includes('stolen')
  ) {
    return 'Card was declined by your bank. Please check your balance or use another card.';
  }

  if (msg.includes('invalid card') || msg.includes('invalid token') || msg.includes('token')) {
    return 'Your saved card is no longer valid. Please update your card.';
  }

  return 'Automatic card deduction failed due to insufficient balance or a bank decline.';
}

/**
 * Computes the next retry timestamp using a production backoff schedule:
 * - Attempt 0 (initial renewal failure) -> +24h (Retry 1)
 * - Retry 1 -> +24h (Retry 2, Day 2)
 * - Retry 2 -> +48h (Retry 3, Day 4)
 * - Retry 3 -> +72h (Retry 4, Day 7)
 * - Retry >= 4 -> null (automated retries exhausted; remains locked until user pays/updates card)
 */
export function computeNextRetryAt(retryCountAfterFailure: number, fromDate: Date = new Date()): string | null {
  const hoursByAttempt: Record<number, number> = {
    0: 24,
    1: 24,
    2: 48,
    3: 72,
  };
  const hours = hoursByAttempt[retryCountAfterFailure];
  if (!hours) return null;
  return new Date(fromDate.getTime() + hours * 60 * 60 * 1000).toISOString();
}
