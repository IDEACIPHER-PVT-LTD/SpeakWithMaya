/**
 * Phone number for logs: country code and last 3 digits only (e.g. 94***123).
 * Login codes and full numbers never go to the logs: anyone who can read them could sign in
 * (or delete an account) with a fresh code.
 */
export function maskPhone(phone: string): string {
  const digits = (phone || '').replace(/\D/g, '');
  if (digits.length < 6) return '***';
  return `${digits.slice(0, 2)}***${digits.slice(-3)}`;
}
