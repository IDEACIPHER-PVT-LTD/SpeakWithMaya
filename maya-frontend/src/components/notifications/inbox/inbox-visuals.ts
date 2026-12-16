import type { ImageSourcePropType } from 'react-native';

/** The picture and its tile tint for each message type (canvas Main / DesktopInbox rows). */
export interface InboxVisual {
  image: ImageSourcePropType;
  tint: string;
}

const CLOCK: InboxVisual = { image: require('@/assets/images/mayaclock.png'), tint: '#EFF6FF' };
const FIRE: InboxVisual = { image: require('@/assets/images/fire-animated-small.webp'), tint: '#FFF4E5' };
const THUMB: InboxVisual = { image: require('@/assets/images/mayathumb.webp'), tint: '#EFF6FF' };
const MISSED: InboxVisual = { image: require('@/assets/images/maya-sad.webp'), tint: '#EFF6FF' };
const CELEBRATE: InboxVisual = { image: require('@/assets/images/maya-celebrate.webp'), tint: '#F3EEFF' };
const BULB: InboxVisual = { image: require('@/assets/images/maya-hints-bulb.webp'), tint: '#FFF7E6' };
const MAINTENANCE: InboxVisual = { image: require('@/assets/images/maya-maintenance.webp'), tint: '#FFF7ED' };
const PAYMENT: InboxVisual = { image: require('@/assets/images/maya-payment-confirming.webp'), tint: '#FEF2F2' };
const WAVING: InboxVisual = { image: require('@/assets/images/maya-waving.webp'), tint: '#EFF6FF' };

export function visualFor(type: string): InboxVisual {
  switch (type) {
    case 'daily_reminder':
    case 'minutes_back':
    case 'premium_ending':
    case 'intro_ending':
      return CLOCK;
    case 'first_call_done':
    case 'daily_goal_done':
    case 'upgrade_minutes':
    case 'upgrade_intro':
      return THUMB;
    case 'xp_level_up':
    case 'level2_preview':
    case 'welcome_premium':
    case 'new_conversations':
      return CELEBRATE;
    case 'out_of_hints':
      return BULB;
    case 'week_away':
      return MISSED;
    case 'streak_risk':
    case 'streak_milestone':
      return FIRE;
    case 'weekly_report':
      return THUMB;
    case 'winback_3d':
      return MISSED;
    case 'level_complete':
      return CELEBRATE;
    case 'hints_low':
      return BULB;
    case 'maintenance':
      return MAINTENANCE;
    case 'payment_failed':
      return PAYMENT;
    default:
      return WAVING;
  }
}
