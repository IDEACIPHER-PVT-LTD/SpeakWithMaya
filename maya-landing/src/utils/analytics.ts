declare global {
  interface Window {
    dataLayer?: Record<string, unknown>[];
  }
}

export interface PlanSelectionPayload {
  plan_name: 'Starter' | 'Premium';
  billing_period: 'monthly';
  /** The first charge in LKR (the intro price while an intro offer runs); 0 for Starter. */
  value: number;
  currency: 'LKR';
}

export function pushLandingDataLayerEvent(
  event: string,
  params: Record<string, unknown> = {}
): void {
  if (typeof window === 'undefined') return;
  window.dataLayer = window.dataLayer || [];
  window.dataLayer.push({
    event,
    ...params,
  });
}

export function trackLandingViewPlanSelection(): void {
  pushLandingDataLayerEvent('view_plan_selection');
}

export function trackLandingSelectPlan({
  planName,
  value,
}: {
  planName: PlanSelectionPayload['plan_name'];
  value: number;
}): void {
  const plan: PlanSelectionPayload = {
    plan_name: planName,
    billing_period: 'monthly',
    value,
    currency: 'LKR',
  };
  pushLandingDataLayerEvent('select_plan', {
    plan_name: plan.plan_name,
    content_name: plan.plan_name,
    content_type: 'product',
    billing_period: plan.billing_period,
    value: plan.value,
    currency: plan.currency,
  });
}
