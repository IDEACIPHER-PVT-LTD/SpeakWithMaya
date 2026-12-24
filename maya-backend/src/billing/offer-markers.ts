import { createHmac } from 'node:crypto';

/**
 * One-time offers must stay one-time when a learner deletes their account and signs up again with
 * the same number. Before the account is deleted we keep, per offer used, a row in
 * offer_usage_markers (migration 050) keyed by a one-way HMAC of the phone number.
 *
 * The key (OFFER_MARKER_SECRET) lives only in the backend's environment, never in the database, so a
 * copy of the database alone cannot be turned back into phone numbers by trying every number.
 * Without the key nothing is written or checked (offers then behave as before; nothing breaks).
 */

export const INTRO_OFFER = 'intro_offer';

/** The marker name of a promotion (Pro Pass, campaign) code. */
export const promoOffer = (code: string): string => `promo:${(code || '').trim().toLowerCase()}`;

const TABLE = 'offer_usage_markers';

/** Digits only, with a local 0XXXXXXXXX number turned into 94XXXXXXXXX. */
function normalizePhone(phone: string): string {
  const digits = (phone || '').replace(/\D/g, '');
  return digits.length === 10 && digits.startsWith('0') ? `94${digits.slice(1)}` : digits;
}

/** HMAC-SHA256 of the normalised number, or null without a key or a real number. */
export function offerMarkerHash(secret: string | null | undefined, phone: string): string | null {
  const normalized = normalizePhone(phone);
  if (!secret || normalized.length < 9) return null;
  return createHmac('sha256', secret).update(`offer-marker:v1:${normalized}`).digest('hex');
}

/** The secret from Nest config or the environment. */
export function readOfferMarkerSecret(config?: { get<T = string>(key: string): T | undefined }): string | null {
  const value = (config ? config.get<string>('OFFER_MARKER_SECRET') : process.env.OFFER_MARKER_SECRET) || '';
  return value.trim() || null;
}

/** Has this number already used the offer (on an account that was since deleted)? */
export async function hasUsedOffer(
  db: any,
  secret: string | null | undefined,
  phone: string,
  offer: string,
): Promise<boolean> {
  const hash = offerMarkerHash(secret, phone);
  if (!hash) return false;
  try {
    const { data, error } = await db.from(TABLE).select('offer').eq('phone_hash', hash).eq('offer', offer).limit(1);
    if (error) return false;
    return Array.isArray(data) && data.length > 0;
  } catch {
    return false;
  }
}

/** Record the offers this number has used. Returns how many distinct offers were sent. */
export async function recordUsedOffers(
  db: any,
  secret: string | null | undefined,
  phone: string,
  offers: string[],
): Promise<number> {
  const hash = offerMarkerHash(secret, phone);
  const unique = [...new Set(offers.filter(Boolean))];
  if (!hash || unique.length === 0) return 0;
  const rows = unique.map((offer) => ({ phone_hash: hash, offer }));
  const { error } = await db.from(TABLE).upsert(rows, { onConflict: 'phone_hash,offer', ignoreDuplicates: true });
  if (error) throw new Error(error.message);
  return unique.length;
}
