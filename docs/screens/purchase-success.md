# Screen Fidelity Report: Purchase Success (`purchase-success`)

- **Screen ID:** `purchase-success`
- **Component:** `PurchaseSuccessModal` ([purchase-success-modal.tsx](../../maya-frontend/src/components/premium/purchase-success-modal.tsx)), rendered by `PlanPopupsHost`
- **Opened by:** `openPurchaseSuccess()` in [premium-store.ts](../../maya-frontend/src/services/store/premium-store.ts)
- **Status:** Approved by the user on 2026-12-11 (derived screen, including the new Maya poses). There is no design for this screen in `design/inbox/`. It is built only from the approved plan popup pieces (`PlanSplitLayout`, `ChangeRow`, `BenefitList`, `MayaPrimaryButton`), the same way as the plan announcement.

---

## 1. When it shows

It replaces the plain `mayaAlert.success()` message after a confirmed payment:

| Trigger | Item |
|---|---|
| Premium popup, payment confirmed right away (saved card or PayHere popup) | Premium |
| Hint packs popup, payment confirmed right away | Hints, with the pack name and count |
| Return from PayHere checkout (`?payment=success`, on any page or `/upgrade`) | Premium |
| Late confirmation by the pending purchase tracker (same page, or the next app load) | Premium, or Hints without the count |

It does not show for failed, cancelled or still-pending payments, or a second time for the same order.

## 2. Layout

### Desktop / tablet (≥ 768 px): split layout, max width 860
- **Left blue panel:** title, subtitle, a "what changed" box, Maya rising in: `celebrate` (both fists up) for Premium, `bulb` (holding a lightbulb) for hints.
- **Right side:** a "your plan now" card, the benefit list (Premium only), the main button.
- No "Maybe later" or "Secure payment by PayHere" footer: the payment is done.

### Phone (< 768 px): bottom sheet
- Blue header with the title, subtitle and Maya.
- Body: the "what changed" rows (light), the "your plan now" card, the main button. The Premium benefit list is left out so the sheet fits without scrolling.

## 3. Content

### Premium
- **Title:** Welcome to Premium
- **Subtitle:** Your payment is confirmed. Premium is active now. Here's what you get.
- **What changed:** Minutes `5 a day → Unlimited`; Hints `<starterPerCall> a call → <hintsPerMonth> a month` (same rows as the Premium popup).
- **Your plan now:** Minutes `Unlimited`, Hints ready `<hints.total>`, Next payment `LKR <amount> on <date>` (from `GET /v1/billing/me`; each row hidden when unknown), "You can cancel anytime from your Account page."
- **What's included** (desktop): `premiumBenefits()`.
- **Button:** Start practising (closes).

### Hints
- **Title:** Hints added
- **Subtitle:** Your payment is confirmed. `<n>` more hints are ready for your next call. (Without the count: "Your new hints are ready for your next call.")
- **What changed:** Hints added `+<n>` (when known), Hints you have now `<hints.total>`.
- **Your purchase:** Pack, Hints added, Hints you have now, "Bought hints stay on your account until you use them." (bought hints are `addon_hints_balance`, which the monthly reset in `applyPremiumPeriod` keeps).
- **Button:** Back to practice (closes).

## 3b. Confirming your payment (`PaymentPendingModal`)

Shown instead of the old "Payment Processing" alert when PayHere reported success but the server has not confirmed the payment within the first few seconds. A compact single-column card (max width 420; bottom sheet on phones), smaller than the split layout:

- Maya looking at her phone (`confirming`, 116 px) on a soft blue circle.
- **Title:** Confirming your payment
- **Text:** This usually takes a few seconds. We'll show Premium (or: your hints) on your account as soon as it's confirmed.
- **Status pill:** spinner + "Checking with PayHere".
- **Button:** Continue (closes; the check keeps running). Fine print: "You can keep using the app while we check."
- **When confirmed:** switches to the success popup by itself.
- **Slow** (not confirmed after about 3 minutes of checks): amber pill "Still waiting for PayHere"; text adds "You don't need to pay again."
- **Fails late:** the popup closes and the existing "Payment Failed" alert shows.

Previews: `?previewPopup=purchase_pending`, `purchase_pending_hints`, `purchase_pending_slow`.

## 4. Platform checks
- Universal code: React Native primitives only, no DOM.
- Typography through `fontStyle()`; colours from the plan popup palette (`#2F5BFF`, `#0C1B33`, `#64748B`, `#F3F6FF`).
- Maya art: transparent PNGs, no `tintColor`. The poses `maya-premium-celebrate.png`, `maya-hints-bulb.png`, `maya-hints-thinking.png` (hint packs popup) and `maya-payment-confirming.png` (for the planned "Confirming your payment" popup, not used yet) were generated from `maya-celebrate.png` as the character reference, then had the background removed and were cropped. Approved with the screen.
- Reduce motion: Maya's rise animation is skipped (inherited from `PlanSplitLayout`).

## 5. Review
Dev preview (localhost only): open any app page with `?previewPopup=purchase_premium` or `?previewPopup=purchase_hints`.
Late confirmation: `?previewPopup=purchase_pending` (Premium) or `?previewPopup=purchase_pending_hints` shows "Confirming your payment", then the success popup about 5 seconds later. `?previewPopup=purchase_pending_slow` shows the slow state.
