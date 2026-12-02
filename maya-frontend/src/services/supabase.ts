import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { Platform } from 'react-native';
import { getBackendBaseUrl } from '@/utils/backend-url';

const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL || '';
const supabaseAnonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || '';

export const supabase: SupabaseClient | null =
  supabaseUrl && supabaseAnonKey ? createClient(supabaseUrl, supabaseAnonKey) : null;

// Clean up any historical test data stored in browser localStorage
if (Platform.OS === 'web' && typeof window !== 'undefined' && window.localStorage) {
  try {
    window.localStorage.removeItem('maya_local_practice_history');
  } catch {}
}

export interface SessionHistoryRecord {
  id: string;
  user_id?: string;
  start_time: string;
  end_time?: string;
  duration_seconds: number;
  topic: string;
  overall_score: number;
  fluency_score: number;
  grammar_score: number;
  pronunciation_score: number;
  status: 'active' | 'completed' | 'dropped';
  fullConversationAudioUrl?: string | null;
  userAudioUrl?: string | null;
  modelAudioUrl?: string | null;
  user_rating?: number | null;
  user_feedback?: string | null;
  summary?: string | null;
  turns?: Array<{
    role: 'user' | 'model';
    text: string;
    audioUrl?: string | null;
    timestamp?: string;
  }>;
  corrections?: Array<{
    id?: string;
    studentSaid: string;
    moreNatural: string;
    explanation: string;
    highlightWords?: string[];
    timestamp?: string;
  }>;
  roadmap_level_id?: string;
  roadmapLevelId?: string;
  level_number?: number;
  scenario_id?: string;
  scenarioId?: string;
  scenario_title?: string;
  scenarioTitle?: string;
  is_roadmap?: boolean;
  isRoadmap?: boolean;
  /** false: list record without transcript/corrections (load with fetchPracticeSessionDetail) */
  details_loaded?: boolean;
  corrections_count?: number;
  hints_used_count?: number;
  hintsUsedCount?: number;
}


/**
 * Persists a completed session to Supabase.
 */
export async function persistSessionRecord(record: SessionHistoryRecord): Promise<void> {
  // Only call direct PostgREST if anon key is a valid JWT; otherwise backend /finish handles it
  if (!supabase || !supabaseAnonKey.startsWith('ey')) return;

  try {
    // 1. Upsert session row
    const payload: any = {
      id: record.id,
      duration_seconds: record.duration_seconds,
      topic: record.topic,
      overall_score: record.overall_score,
      fluency_score: record.fluency_score,
      grammar_score: record.grammar_score,
      pronunciation_score: record.pronunciation_score,
      status: record.status,
      end_time: record.end_time || new Date().toISOString(),
    };
    if (record.hints_used_count !== undefined || record.hintsUsedCount !== undefined) {
      payload.hints_used_count = record.hints_used_count ?? record.hintsUsedCount ?? 0;
    }
    await supabase.from('sessions').upsert(payload);

    // 2. Insert turns if present (clean existing first to prevent duplicate entries)
    if (record.turns && record.turns.length > 0) {
      await supabase.from('session_turns').delete().eq('session_id', record.id);
      const turnsData = record.turns.map((t, idx) => ({
        session_id: record.id,
        turn_order: idx + 1,
        role: t.role,
        text_transcript: t.text,
      }));
      await supabase.from('session_turns').insert(turnsData);
    }

    // 3. Insert grammar corrections if present
    if (record.corrections && record.corrections.length > 0) {
      await supabase.from('grammar_corrections').delete().eq('session_id', record.id);
      const correctionsData = record.corrections.map((c) => ({
        session_id: record.id,
        student_said: c.studentSaid,
        more_natural: c.moreNatural,
        explanation: c.explanation,
        highlight_words: c.highlightWords || [],
      }));
      await supabase.from('grammar_corrections').insert(correctionsData);
    }
  } catch (err) {
    console.warn('[Supabase Sync Error]:', err);
  }
}

export function isIntroSessionTopic(topic?: string | null, scenarioTitle?: string | null, scenarioId?: string | null): boolean {
  const t = ((topic || '') + ' ' + (scenarioTitle || '') + ' ' + (scenarioId || '')).toLowerCase();
  return (
    t.includes('intro') ||
    t.includes('onboarding') ||
    t.includes('free trial')
  );
}

/**
 * Lightweight session list for periodic stats sync (durations + roadmap ids only).
 * Avoids downloading every transcript/correction on each 60 s / focus refresh.
 * Falls back to the full list if the backend does not support ?view=summary yet.
 */
export async function fetchPracticeSessionSummaries(): Promise<
  Array<{ id: string; duration_seconds: number; roadmap_level_id?: string | null; roadmapLevelId?: string | null; status?: string; topic?: string }>
> {
  if (Platform.OS === 'web' && typeof window !== 'undefined' && window.location.pathname.startsWith('/admin')) {
    return [];
  }
  if (!OnboardingStore.getState().accessToken) {
    return [];
  }
  try {
    const headers = await getAuthHeaders();
    const res = await fetch(`${getBackendBaseUrl()}/v1/sessions?view=summary`, { method: 'GET', headers });
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data)) return data;
    }
  } catch {}
  return fetchAllPracticeSessions();
}

/**
 * Latest sessions with only the fields the dashboard's resume banner needs
 * (topic, scenario, summary, timing). Much smaller and faster than the full history.
 * Falls back to the full list if the backend does not support ?view=resume yet.
 */
export async function fetchResumeCandidates(): Promise<any[]> {
  if (Platform.OS === 'web' && typeof window !== 'undefined' && window.location.pathname.startsWith('/admin')) {
    return [];
  }
  if (!OnboardingStore.getState().accessToken) {
    return [];
  }
  try {
    const headers = await getAuthHeaders();
    const res = await fetch(`${getBackendBaseUrl()}/v1/sessions?view=resume`, { method: 'GET', headers });
    if (res.ok) {
      const data = await res.json();
      // An older backend ignores ?view=resume and returns full records (with session_turns)
      if (Array.isArray(data)) return data;
    }
  } catch {}
  return fetchAllPracticeSessions();
}

/**
 * History list without transcripts/corrections (details_loaded: false on each record).
 * Falls back to the full list if the backend does not support ?view=list yet.
 */
export async function fetchPracticeSessionList(options?: {
  limit?: number;
  offset?: number;
}): Promise<SessionHistoryRecord[]> {
  if (Platform.OS === 'web' && typeof window !== 'undefined' && window.location.pathname.startsWith('/admin')) {
    return [];
  }
  if (!OnboardingStore.getState().accessToken) {
    return [];
  }
  try {
    const headers = await getAuthHeaders();
    const qs = new URLSearchParams({ view: 'list' });
    if (options?.limit && options.limit > 0) qs.set('limit', String(options.limit));
    if (typeof options?.offset === 'number' && options.offset >= 0) qs.set('offset', String(options.offset));
    const res = await fetch(`${getBackendBaseUrl()}/v1/sessions?${qs.toString()}`, { method: 'GET', headers });
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data)) {
        return data.filter((s: any) => !isIntroSessionTopic(s.topic, s.scenario_title || s.scenarioTitle, s.scenario_id || s.scenarioId));
      }
    }
  } catch {}
  return fetchAllPracticeSessions();
}

/** One of the signed-in user's sessions with transcript and corrections, or null. */
export async function fetchPracticeSessionDetail(sessionId: string): Promise<SessionHistoryRecord | null> {
  if (!OnboardingStore.getState().accessToken) return null;
  try {
    const headers = await getAuthHeaders();
    const res = await fetch(`${getBackendBaseUrl()}/v1/sessions/${encodeURIComponent(sessionId)}`, { method: 'GET', headers });
    if (res.ok) {
      const data = await res.json();
      if (data && data.id && Array.isArray(data.turns)) return data as SessionHistoryRecord;
    }
  } catch {}
  return null;
}

/**
 * Fetches practice sessions directly from Supabase / Backend API (no localStorage).
 */
export async function fetchAllPracticeSessions(): Promise<SessionHistoryRecord[]> {
  // If on admin route or no user access token exists, skip network request
  if (Platform.OS === 'web' && typeof window !== 'undefined' && window.location.pathname.startsWith('/admin')) {
    return [];
  }
  const token = OnboardingStore.getState().accessToken;
  if (!token) {
    return [];
  }

  const backendUrl = getBackendBaseUrl();

  // 1. Fetch authoritative records from backend API (connected to Supabase via service role key)
  try {
    const headers = await getAuthHeaders();
    const res = await fetch(`${backendUrl}/v1/sessions`, {
      method: 'GET',
      headers,
    });
    if (res.ok) {
      const serverSessions: SessionHistoryRecord[] = await res.json();
      if (Array.isArray(serverSessions)) {
        return serverSessions.filter((s) => !isIntroSessionTopic(s.topic, s.scenario_title || s.scenarioTitle, s.scenario_id || s.scenarioId));
      }
    } else {
      console.warn(`[fetchAllPracticeSessions] Backend returned ${res.status}: ${res.statusText}`);
    }
  } catch (err) {
    console.warn('[fetchAllPracticeSessions] Backend fetch error:', err);
  }

  // 2. Direct Supabase query if anon key is configured
  if (supabase && supabaseAnonKey.startsWith('ey')) {
    try {
      const currentUserId = OnboardingStore.getState().user?.id;
      let query = supabase
        .from('sessions')
        .select('*, session_turns(*), grammar_corrections(*)');

      if (currentUserId) {
        query = query.eq('user_id', currentUserId);
      }

      const { data: rawSessions, error } = await query.order('start_time', { ascending: false });
      const sessions = (rawSessions || []).filter((s: any) => !isIntroSessionTopic(s.topic, s.scenario_title || s.scenarioTitle, s.scenario_id || s.scenarioId));

      if (!error && sessions && sessions.length > 0) {
        return sessions.map((s: any) => ({
          id: s.id,
          user_id: s.user_id,
          start_time: s.start_time || s.created_at,
          end_time: s.end_time,
          duration_seconds: s.duration_seconds || 0,
          topic: s.topic || 'General Practice',
          overall_score: s.overall_score || 85,
          fluency_score: s.fluency_score || 84,
          grammar_score: s.grammar_score || 82,
          pronunciation_score: s.pronunciation_score || 86,
          status: s.status || 'completed',
          fullConversationAudioUrl: s.full_conversation_audio_url || s.fullConversationAudioUrl || (s.id ? `${backendUrl}/v1/sessions/${s.id}/recording-audio?type=full` : null),
          userAudioUrl: s.user_audio_url || s.userAudioUrl || (s.id ? `${backendUrl}/v1/sessions/${s.id}/recording-audio?type=user` : null),
          modelAudioUrl: s.model_audio_url || s.modelAudioUrl || (s.id ? `${backendUrl}/v1/sessions/${s.id}/recording-audio?type=model` : null),
          user_rating: s.user_rating ?? null,
          user_feedback: s.user_feedback ?? null,
          summary: s.summary ?? null,
          turns: (s.session_turns || [])
            .sort((a: any, b: any) => (a.turn_order || 0) - (b.turn_order || 0))
            .map((t: any) => ({
              role: t.role,
              text: t.text_transcript,
              audioUrl: t.audio_url || t.audioUrl || (s.id ? `${backendUrl}/v1/sessions/${s.id}/recording-audio?type=turn&speaker=${t.role || 'user'}&index=${t.turn_order ?? 0}` : null),
              timestamp: t.timestamp || t.created_at,
            })),
          corrections: (s.grammar_corrections || []).map((c: any) => ({
            id: c.id,
            studentSaid: c.student_said,
            moreNatural: c.more_natural,
            explanation: c.explanation,
            highlightWords: c.highlight_words || [],
            timestamp: c.created_at,
          })),
          roadmap_level_id: s.roadmap_level_id || s.roadmapLevelId,
          roadmapLevelId: s.roadmap_level_id || s.roadmapLevelId,
          level_number: s.level_number || s.levelNumber,
          is_roadmap: Boolean(s.is_roadmap || s.roadmap_level_id || s.roadmapLevelId),
          isRoadmap: Boolean(s.is_roadmap || s.roadmap_level_id || s.roadmapLevelId),
          scenario_id: s.scenario_id || s.scenarioId,
          scenario_title: s.scenario_title || s.scenarioTitle,
        }));
      }
    } catch (err) {
      console.warn('[fetchAllPracticeSessions] Direct Supabase error:', err);
    }
  }

  return [];
}

import { OnboardingStore } from './store/onboarding-store';

/**
 * Resolves authentication headers for backend API requests.
 * Uses active OnboardingStore user session JWT if logged in,
 * otherwise Supabase session JWT, and falls back to configured publishable/anon key.
 */
export async function getAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };

  // 1. Check OnboardingStore user access token
  const onboardingToken = OnboardingStore.getState().accessToken;
  if (onboardingToken) {
    headers['Authorization'] = `Bearer ${onboardingToken}`;
    return headers;
  }

  // 2. Check Supabase auth session
  try {
    if (supabase) {
      const { data } = await supabase.auth.getSession();
      if (data?.session?.access_token) {
        headers['Authorization'] = `Bearer ${data.session.access_token}`;
        return headers;
      }
    }
  } catch (err) {
    console.warn('[getAuthHeaders] Error retrieving session:', err);
  }

  // 3. Fallback to publishable/anon key
  if (supabaseAnonKey) {
    headers['Authorization'] = `Bearer ${supabaseAnonKey}`;
  }

  return headers;
}
