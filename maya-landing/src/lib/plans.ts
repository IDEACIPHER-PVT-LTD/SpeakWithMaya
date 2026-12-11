import { cacheLife } from "next/cache";

/**
 * Plans shown in the landing page's pricing section, read from the backend's public
 * `GET /v1/plans` (the same catalog the app uses), so prices, the intro offer and hint
 * counts follow what the admin sets instead of being copied into this site by hand.
 */

const API_BASE_URL = (
  process.env.MAYA_API_URL || "https://api.speakwithmaya.com"
).replace(/\/+$/, "");
const FETCH_TIMEOUT_MS = 5_000;

export interface LandingStarterPlan {
  name: string;
  minutesPerDay: number;
  features: string[];
}

export interface LandingPremiumPlan {
  name: string;
  priceLkr: number;
  /** Discounted first months, or null when there is no intro offer. */
  introOffer: { priceLkr: number; months: number } | null;
  hintsPerMonth: number;
  features: string[];
}

export interface LandingPlans {
  starter: LandingStarterPlan;
  premium: LandingPremiumPlan;
}

/**
 * Used only when the backend cannot be reached (for example during a build with no network).
 * Mirrors the backend's built-in defaults (maya-backend/src/billing/plan-rules.ts and
 * AuthService.getPlansCatalog).
 */
export const FALLBACK_PLANS: LandingPlans = {
  starter: {
    name: "Starter",
    minutesPerDay: 5,
    features: [
      "5 AI conversation minutes / day",
      "2 hints per call",
      "Level 1 Roadmap Practice",
      "Voice captions",
    ],
  },
  premium: {
    name: "Premium",
    priceLkr: 3600,
    introOffer: { priceLkr: 2880, months: 3 },
    hintsPerMonth: 50,
    features: [
      "Unlimited AI conversation",
      "50 hints every month",
      "Up to 30-minute practice sessions",
      "All roadmap levels",
      "Pronunciation and grammar feedback",
      "Full conversation history",
    ],
  },
};

function isPositiveNumber(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v) && v > 0;
}

function asFeatures(v: unknown): string[] | null {
  if (!Array.isArray(v)) return null;
  const list = v.filter((f): f is string => typeof f === "string" && f.trim() !== "");
  return list.length > 0 ? list : null;
}

/** Turns the `/v1/plans` response into LandingPlans, or null when it is not the expected shape. */
export function parsePlansResponse(body: unknown): LandingPlans | null {
  const plans = (body as { subscriptionPlans?: unknown })?.subscriptionPlans;
  if (!Array.isArray(plans)) return null;
  const starter = plans.find((p) => p?.id === "starter");
  const premium = plans.find((p) => p?.id === "premium");
  if (!starter || !premium) return null;

  const starterFeatures = asFeatures(starter.features);
  const premiumFeatures = asFeatures(premium.features);
  if (!starterFeatures || !premiumFeatures || !isPositiveNumber(premium.priceLkr)) return null;

  const intro = premium.introOffer;
  const introOffer =
    intro &&
    isPositiveNumber(intro.priceLkr) &&
    isPositiveNumber(intro.months) &&
    intro.priceLkr < premium.priceLkr
      ? { priceLkr: intro.priceLkr, months: intro.months }
      : null;

  return {
    starter: {
      name: typeof starter.name === "string" && starter.name ? starter.name : "Starter",
      minutesPerDay: isPositiveNumber(starter.minutes) ? starter.minutes : 5,
      features: starterFeatures,
    },
    premium: {
      name: typeof premium.name === "string" && premium.name ? premium.name : "Premium",
      priceLkr: premium.priceLkr,
      introOffer,
      hintsPerMonth: isPositiveNumber(premium.hintsPerMonth) ? premium.hintsPerMonth : 0,
      features: premiumFeatures,
    },
  };
}

/**
 * The current plans. Cached on the server: refreshed in the background every 10 minutes, so an
 * admin price change reaches the landing page within about that long. When the backend is down
 * the built-in fallback is used and retried after a minute.
 */
export async function getLandingPlans(): Promise<LandingPlans> {
  "use cache";
  try {
    const res = await fetch(`${API_BASE_URL}/v1/plans`, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const parsed = parsePlansResponse(await res.json());
    if (!parsed) throw new Error("unexpected response shape");
    cacheLife({ stale: 300, revalidate: 600, expire: 86_400 });
    return parsed;
  } catch (err) {
    console.warn(
      `[landing] Could not load plans from ${API_BASE_URL}/v1/plans, using fallback: ${
        err instanceof Error ? err.message : String(err)
      }`,
    );
    cacheLife("minutes");
    return FALLBACK_PLANS;
  }
}
