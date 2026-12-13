import { useSyncExternalStore } from 'react';
import { dismissInboxItem, fetchInbox, markAllInboxRead, markInboxRead } from './inbox-api';
import type { InboxItem } from './inbox-model';

/**
 * The learner's in-app messages, kept in step by GET /inbox (sign-in, reconnect) and the
 * /events socket ('notification.new' / 'notification.changed'). Changes are optimistic.
 */
export interface InboxState {
  items: InboxItem[];
  loaded: boolean;
  /** Toast messages that arrived while the app was open, oldest first. */
  toastQueue: InboxItem[];
}

const EMPTY: InboxState = { items: [], loaded: false, toastQueue: [] };
let state: InboxState = EMPTY;
const listeners = new Set<() => void>();
/** Bumped on clear(), so a load that started before sign-out is dropped. */
let generation = 0;

function set(patch: Partial<InboxState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

function patchItems(ids: string[], patch: Partial<InboxItem>) {
  const set_ = new Set(ids);
  set({ items: state.items.map((i) => (set_.has(i.id) ? { ...i, ...patch } : i)) });
}

/** A socket event as the events client delivers it. */
export interface InboxEvent {
  type: string;
  [key: string]: unknown;
}

export const InboxStore = {
  getState: (): InboxState => state,
  subscribe(l: () => void): () => void {
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  },

  async load(): Promise<void> {
    const gen = generation;
    try {
      const view = await fetchInbox();
      if (gen !== generation) return;
      set({ items: view.items, loaded: true });
    } catch {
      // Signed out or offline: keep what we have; the next resync tries again.
    }
  },

  apply(e: InboxEvent): void {
    if (e.type === 'notification.new') {
      const item = e.item as InboxItem | undefined;
      if (!item?.id || state.items.some((i) => i.id === item.id)) return;
      set({
        items: [item, ...state.items],
        toastQueue: item.surface === 'toast' ? [...state.toastQueue, item] : state.toastQueue,
      });
      return;
    }
    if (e.type === 'notification.changed') {
      const ids = Array.isArray(e.ids) ? (e.ids as string[]) : [];
      if (!ids.length) return;
      if (e.resolved) {
        const gone = new Set(ids);
        set({ items: state.items.filter((i) => !gone.has(i.id)) });
        return;
      }
      if (e.read) patchItems(ids, { read: true });
      if (e.dismissed) patchItems(ids, { dismissed: true });
    }
  },

  async read(id: string): Promise<void> {
    const item = state.items.find((i) => i.id === id);
    if (!item || item.read) return;
    patchItems([id], { read: true });
    try {
      await markInboxRead(id);
    } catch {
      // Harmless: it stays read here and the next load shows the server's view.
    }
  },

  async readAll(): Promise<void> {
    const ids = state.items.filter((i) => !i.read).map((i) => i.id);
    if (!ids.length) return;
    patchItems(ids, { read: true });
    try {
      await markAllInboxRead();
    } catch {
      // As read().
    }
  },

  async dismiss(id: string): Promise<void> {
    const item = state.items.find((i) => i.id === id);
    if (!item || item.dismissed || item.surface === 'urgent') return;
    patchItems([id], { dismissed: true });
    try {
      await dismissInboxItem(id);
    } catch {
      patchItems([id], { dismissed: false });
    }
  },

  shiftToast(): InboxItem | undefined {
    const [next, ...rest] = state.toastQueue;
    if (next) set({ toastQueue: rest });
    return next;
  },

  /** Sign-out. */
  clear(): void {
    generation++;
    state = EMPTY;
    listeners.forEach((l) => l());
  },
};

export function useInbox(): InboxState {
  return useSyncExternalStore(InboxStore.subscribe, InboxStore.getState, InboxStore.getState);
}

/** Which weekly-report item the Your week view shows (null = closed). */
let week: InboxItem | null = null;
const weekListeners = new Set<() => void>();
export const YourWeekStore = {
  getState: (): InboxItem | null => week,
  subscribe(l: () => void): () => void {
    weekListeners.add(l);
    return () => {
      weekListeners.delete(l);
    };
  },
  open(item: InboxItem): void {
    week = item;
    weekListeners.forEach((l) => l());
  },
  close(): void {
    if (week === null) return;
    week = null;
    weekListeners.forEach((l) => l());
  },
};

export function useYourWeek(): InboxItem | null {
  return useSyncExternalStore(YourWeekStore.subscribe, YourWeekStore.getState, YourWeekStore.getState);
}

/** A request to start or resume practice exactly like the hero's main button; Home consumes it. */
let practiceRequested = false;
const practiceListeners = new Set<() => void>();
export const PracticeIntent = {
  request(): void {
    practiceRequested = true;
    practiceListeners.forEach((l) => l());
  },
  /** True once per request. */
  take(): boolean {
    const was = practiceRequested;
    practiceRequested = false;
    return was;
  },
  subscribe(l: () => void): () => void {
    practiceListeners.add(l);
    return () => {
      practiceListeners.delete(l);
    };
  },
};
