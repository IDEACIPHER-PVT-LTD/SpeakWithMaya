/**
 * Call recordings live in the `session-recordings` bucket, one folder per session id:
 *   <sessionId>/<file>         (full conversation, legacy whole-call tracks)
 *   <sessionId>/turns/<file>   (per-turn clips)
 * Used by the 7-day retention purge and by account deletion.
 */
export const SESSION_RECORDINGS_BUCKET = 'session-recordings';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PLACEHOLDER = '.emptyFolderPlaceholder';

export interface RecordingBucket {
  list(prefix?: string, opts?: { limit?: number }): Promise<{ data: Array<{ name?: string }> | null; error: unknown }>;
  remove(paths: string[]): Promise<{ data: unknown; error: { message?: string } | null }>;
}

/** Every file path of one session folder, turn clips included. */
export async function listSessionRecordingPaths(bucket: RecordingBucket, folder: string): Promise<string[]> {
  const paths: string[] = [];
  const { data: rootFiles } = await bucket.list(folder, { limit: 1000 });
  for (const f of rootFiles || []) {
    const name = String(f?.name || '');
    if (!name || name === 'turns' || name === PLACEHOLDER) continue;
    paths.push(`${folder}/${name}`);
  }
  const { data: turnFiles } = await bucket.list(`${folder}/turns`, { limit: 1000 });
  for (const f of turnFiles || []) {
    const name = String(f?.name || '');
    if (!name || name === PLACEHOLDER) continue;
    paths.push(`${folder}/turns/${name}`);
  }
  return paths;
}

/** Deletes all recordings of the given sessions. Non-UUID ids are ignored. */
export async function removeSessionRecordings(
  bucket: RecordingBucket,
  sessionIds: string[],
): Promise<{ sessionsProcessed: number; filesDeleted: number; failedSessions: string[] }> {
  let sessionsProcessed = 0;
  let filesDeleted = 0;
  const failedSessions: string[] = [];

  for (const id of sessionIds) {
    if (!UUID_RE.test(String(id))) continue;
    const paths = await listSessionRecordingPaths(bucket, id);
    if (paths.length > 0) {
      const { error } = await bucket.remove(paths);
      if (error) {
        failedSessions.push(id);
        continue;
      }
      filesDeleted += paths.length;
    }
    sessionsProcessed++;
  }

  return { sessionsProcessed, filesDeleted, failedSessions };
}
