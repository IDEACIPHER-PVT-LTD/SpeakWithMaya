import { OnboardingStore } from '../store/onboarding-store';
import { getBackendBaseUrl } from '@/utils/backend-url';

/** One hint pack on sale (admin-editable). */
export interface HintPack {
  id: string;
  name: string;
  hints: number;
  priceLkr: number;
  active?: boolean;
  sortOrder?: number;
}

/** Premium price and intro offer (admin-editable). */
export interface PremiumPlanInfo {
  name: string;
  priceLkr: number;
  introPriceLkr: number;
  introMonths: number;
  hintsPerMonth: number;
}

export type PlanAnnouncementKind = 'plan_moved' | 'meet_premium';

/** GET /v1/billing/me */
export interface MyPlan {
  plan: {
    tier: string;
    status: string;
    isPremium: boolean;
    isTrial: boolean;
    unlimitedMinutes: boolean;
    minutesBalance: number;
    periodEndsAt: string | null;
  };
  hints: { monthly: number; bought: number; total: number; perMonth: number; starterPerCall: number };
  premium: PremiumPlanInfo;
  introOfferAvailable: boolean;
  nextCharge: {
    amountLkr: number;
    isIntro: boolean;
    introChargesLeft: number;
    date: string | null;
    status: string;
    cardMasked: string | null;
  } | null;
  hintPacks: HintPack[];
  announcement: { kind: PlanAnnouncementKind; fromPlan: string | null; fromPlanLabel: string } | null;
}

/** POST /v1/hints/use */
export interface HintUseResult {
  allowed: boolean;
  source: 'free' | 'starter_free' | 'monthly' | 'addon' | 'already_open' | 'none';
  reason?: 'starter_limit' | 'no_hints';
  hintsBalance: number;
  addonHintsBalance: number;
  starterFreeLeft?: number;
}

export interface AdminBillingCatalog {
  premium: { name: string; priceLkr: number; introPriceLkr: number; introMonths: number; hintsPerPeriod: number };
  hintPacks: HintPack[];
  audit: Array<{ id: number; entity: string; entity_id: string; action: string; before: any; after: any; changed_by: string; changed_at: string }>;
}

/** Formats an LKR amount like "LKR 2,880". */
export function formatLkr(amount: number): string {
  return `LKR ${Math.round(amount).toLocaleString('en-US')}`;
}

/** Defaults used until /billing/me answers (and when it fails). Must match the server defaults. */
export const DEFAULT_PREMIUM: PremiumPlanInfo = {
  name: 'Premium',
  priceLkr: 3600,
  introPriceLkr: 2880,
  introMonths: 3,
  hintsPerMonth: 50,
};

class BillingApiService {
  private baseUrl = getBackendBaseUrl();

  /** Admin calls: the admin fetch interceptor (admin-auth-store) adds x-admin-token, which AdminGuard reads first. */
  private headers(_admin = false): Record<string, string> {
    const h: Record<string, string> = { 'Content-Type': 'application/json' };
    const token = OnboardingStore.getState().accessToken;
    if (token) h['Authorization'] = `Bearer ${token}`;
    return h;
  }

  private async json<T>(res: Response, fallbackMsg: string): Promise<T> {
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error((data as any)?.message || fallbackMsg);
    return data as T;
  }

  async getMyPlan(): Promise<MyPlan> {
    const res = await fetch(`${this.baseUrl}/v1/billing/me`, { headers: this.headers() });
    return this.json<MyPlan>(res, 'Could not load your plan');
  }

  async markAnnouncementSeen(): Promise<void> {
    await fetch(`${this.baseUrl}/v1/billing/announcement-seen`, { method: 'POST', headers: this.headers() }).catch(
      () => undefined,
    );
  }

  /** Spends one hint for this call turn. Network errors allow the hint (never block a learner on a hiccup). */
  async useHint(sessionId: string, turnKey: string): Promise<HintUseResult> {
    try {
      const res = await fetch(`${this.baseUrl}/v1/hints/use`, {
        method: 'POST',
        headers: this.headers(),
        body: JSON.stringify({ sessionId, turnKey: turnKey.slice(0, 300) }),
      });
      if (res.status === 401 || res.status >= 500) {
        return { allowed: true, source: 'free', hintsBalance: 0, addonHintsBalance: 0 };
      }
      return await this.json<HintUseResult>(res, 'Could not use hint');
    } catch {
      return { allowed: true, source: 'free', hintsBalance: 0, addonHintsBalance: 0 };
    }
  }

  // ── Admin ──────────────────────────────────────────────────────────────────────────────
  async adminGetCatalog(): Promise<AdminBillingCatalog> {
    const res = await fetch(`${this.baseUrl}/v1/admin/billing/catalog`, { headers: this.headers(true) });
    return this.json<AdminBillingCatalog>(res, 'Could not load plan settings');
  }

  async adminUpdatePremium(patch: Partial<AdminBillingCatalog['premium']>) {
    const res = await fetch(`${this.baseUrl}/v1/admin/billing/premium`, {
      method: 'PUT',
      headers: this.headers(true),
      body: JSON.stringify(patch),
    });
    return this.json<{ success: boolean; premium: AdminBillingCatalog['premium'] }>(res, 'Could not save plan settings');
  }

  async adminCreateHintPack(pack: HintPack) {
    const res = await fetch(`${this.baseUrl}/v1/admin/billing/hint-packages`, {
      method: 'POST',
      headers: this.headers(true),
      body: JSON.stringify(pack),
    });
    return this.json<{ success: boolean; pack: HintPack }>(res, 'Could not create hint pack');
  }

  async adminUpdateHintPack(id: string, patch: Partial<HintPack>) {
    const { id: _ignored, ...body } = patch as HintPack;
    const res = await fetch(`${this.baseUrl}/v1/admin/billing/hint-packages/${encodeURIComponent(id)}`, {
      method: 'PUT',
      headers: this.headers(true),
      body: JSON.stringify(body),
    });
    return this.json<{ success: boolean; pack: HintPack }>(res, 'Could not update hint pack');
  }

  async adminDeleteHintPack(id: string) {
    const res = await fetch(`${this.baseUrl}/v1/admin/billing/hint-packages/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: this.headers(true),
    });
    return this.json<{ success: boolean }>(res, 'Could not delete hint pack');
  }
}

export const billingApi = new BillingApiService();
