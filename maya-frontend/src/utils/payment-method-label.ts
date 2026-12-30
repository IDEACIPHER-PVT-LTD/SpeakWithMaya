/** Wallets PayHere can charge. They have no card number. */
const WALLET_NAMES: Record<string, string> = { HELAPAY: 'HelaPay' };

/**
 * How a learner pays, for the admin pages: "VISA ···· 1234" or "HelaPay".
 * Says so when the card number is missing instead of showing placeholder digits.
 */
export function paymentMethodLabel(method?: string | null, cardMasked?: string | null): string {
  const name = (method || '').trim();
  const wallet = WALLET_NAMES[name.toUpperCase()];
  if (wallet) return wallet;

  const last4 = (cardMasked || '').match(/\d{4}$/)?.[0];
  if (last4) return `${name || 'Card'} ···· ${last4}`;
  return name ? `${name} (no card number)` : 'Not recorded';
}
