import { useSyncExternalStore } from 'react';
import { AppStorage } from '../storage/storage-adapter';
import { OnboardingStore } from '../store/onboarding-store';
import { PremiumStore } from '../store/premium-store';
import { getPushPermission, needsHomeScreenInstall } from './push';

/**
 * Which notification popup is open, and when to ask about practice reminders.
 *
 * We ask (never on first launch) after the 1st and 3rd finished calls, and after the learner
 * changes their daily goal. "Not now" waits 7 days; at most 3 asks in total. Once the learner
 * says yes (or the phone blocks notifications) we stop asking: Account > Notifications remains.
 */
export type ReminderTrigger = 'first_call' | 'third_call' | 'daily_goal';
export type NotificationPopup = { kind: 'ask'; trigger: ReminderTrigger } | { kind: 'settings' } | { kind: 'iphone' };

const KEY = 'maya_reminder_ask_v1';
const MAX_ASKS = 3;
const WAIT_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_SEEN_SESSIONS = 20;

interface AskRecord {
  asks: number;
  lastAskAt: number | null;
  done: boolean;
  callsCompleted: number;
  seenSessions: string[];
  pending: ReminderTrigger | null;
}

const EMPTY: AskRecord = { asks: 0, lastAskAt: null, done: false, callsCompleted: 0, seenSessions: [], pending: null };

let popup: NotificationPopup | null = null;
const listeners = new Set<() => void>();
function setPopup(next: NotificationPopup | null) {
  popup = next;
  listeners.forEach((l) => l());
}

/** Per account, so a shared phone does not carry one learner's answers to another. */
function storageKey(): string | null {
  const id = OnboardingStore.getState().user?.id;
  return id ? `${KEY}:${id}` : null;
}

async function load(): Promise<AskRecord> {
  const key = storageKey();
  if (!key) return { ...EMPTY };
  try {
    const raw = await AppStorage.getItem(key);
    return raw ? { ...EMPTY, ...(JSON.parse(raw) as Partial<AskRecord>) } : { ...EMPTY };
  } catch {
    return { ...EMPTY };
  }
}

async function save(rec: AskRecord): Promise<void> {
  const key = storageKey();
  if (key) await AppStorage.setItem(key, JSON.stringify(rec)).catch(() => {});
}

/** Whether asking now is allowed by the rules (count, wait, already answered). */
export function canAsk(rec: Pick<AskRecord, 'asks' | 'lastAskAt' | 'done'>, now: number): boolean {
  if (rec.done || rec.asks >= MAX_ASKS) return false;
  return rec.lastAskAt === null || now - rec.lastAskAt >= WAIT_MS;
}

/** Only ask when a "yes" can work: not granted already, not blocked, and push is possible here. */
async function deviceCanAsk(): Promise<boolean> {
  const permission = await getPushPermission();
  if (permission === 'default') return true;
  return permission === 'unsupported' && needsHomeScreenInstall();
}

async function show(trigger: ReminderTrigger, rec: AskRecord): Promise<boolean> {
  // Never on top of another popup; a pending ask waits for the next dashboard visit.
  if (!OnboardingStore.getState().accessToken || popup || PremiumStore.getState().sheet) return false;
  if (!canAsk(rec, Date.now()) || !(await deviceCanAsk())) return false;
  rec.asks += 1;
  rec.lastAskAt = Date.now();
  rec.pending = null;
  await save(rec);
  setPopup({ kind: 'ask', trigger });
  return true;
}

export const ReminderAsk = {
  getPopup: () => popup,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  openSettings: () => setPopup({ kind: 'settings' }),
  openIphoneGuide: () => setPopup({ kind: 'iphone' }),
  close: () => setPopup(null),

  /** Call on the call-complete screen. Counts each session once; the ask shows on the dashboard. */
  async noteCallCompleted(sessionId?: string): Promise<void> {
    const rec = await load();
    if (sessionId) {
      if (rec.seenSessions.includes(sessionId)) return;
      rec.seenSessions = [...rec.seenSessions, sessionId].slice(-MAX_SEEN_SESSIONS);
    }
    rec.callsCompleted += 1;
    if (rec.callsCompleted === 1) rec.pending = 'first_call';
    else if (rec.callsCompleted === 3) rec.pending = 'third_call';
    await save(rec);
  },

  /** Call when the dashboard is shown: asks if a finished call left an ask waiting. */
  async showPendingAsk(): Promise<void> {
    const rec = await load();
    if (rec.pending) await show(rec.pending, rec);
  },

  /** Call right after the learner saves a new daily goal. */
  async askAfterGoalChange(): Promise<void> {
    await show('daily_goal', await load());
  },

  /** The learner said yes, or the phone blocked notifications: never ask again. */
  async markDone(): Promise<void> {
    const rec = await load();
    rec.done = true;
    rec.pending = null;
    await save(rec);
  },
};

export function useNotificationPopup(): NotificationPopup | null {
  return useSyncExternalStore(ReminderAsk.subscribe, ReminderAsk.getPopup, ReminderAsk.getPopup);
}
