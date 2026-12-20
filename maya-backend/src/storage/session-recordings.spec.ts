import { describe, it, expect, vi } from 'vitest';
import { listSessionRecordingPaths, removeSessionRecordings } from './session-recordings.js';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';

function fakeBucket(folders: Record<string, Array<{ name: string }>>, removeError: Error | null = null) {
  const removed: string[][] = [];
  return {
    removed,
    bucket: {
      list: vi.fn(async (prefix: string = '') => ({ data: folders[prefix] ?? [], error: null })),
      remove: vi.fn(async (paths: string[]) => {
        removed.push(paths);
        return { data: removeError ? null : paths.map((name) => ({ name })), error: removeError };
      }),
    },
  };
}

describe('listSessionRecordingPaths', () => {
  it('lists root files and turn clips, skipping the turns folder and placeholders', async () => {
    const { bucket } = fakeBucket({
      [A]: [{ name: 'full_conversation.webm' }, { name: 'turns' }, { name: '.emptyFolderPlaceholder' }],
      [`${A}/turns`]: [{ name: 'user_turn_1.webm' }, { name: '.emptyFolderPlaceholder' }],
    });
    expect(await listSessionRecordingPaths(bucket, A)).toEqual([
      `${A}/full_conversation.webm`,
      `${A}/turns/user_turn_1.webm`,
    ]);
  });
});

describe('removeSessionRecordings', () => {
  it("deletes every recording of the given sessions and nothing else", async () => {
    const { bucket, removed } = fakeBucket({
      [A]: [{ name: 'full_conversation.webm' }, { name: 'turns' }],
      [`${A}/turns`]: [{ name: 'user_turn_1.webm' }, { name: 'model_turn_1.webm' }],
      [B]: [{ name: 'full_conversation.webm' }],
    });
    const res = await removeSessionRecordings(bucket, [A]);
    expect(removed.flat()).toEqual([
      `${A}/full_conversation.webm`,
      `${A}/turns/user_turn_1.webm`,
      `${A}/turns/model_turn_1.webm`,
    ]);
    expect(res).toEqual({ sessionsProcessed: 1, filesDeleted: 3, failedSessions: [] });
  });

  it('skips ids that are not session UUIDs (no path tricks)', async () => {
    const { bucket, removed } = fakeBucket({ '': [{ name: A }], '..': [{ name: 'x' }] });
    const res = await removeSessionRecordings(bucket, ['', '..', '../other', 'abc']);
    expect(removed).toEqual([]);
    expect(res.sessionsProcessed).toBe(0);
  });

  it('reports a session whose files could not be removed', async () => {
    const { bucket } = fakeBucket({ [A]: [{ name: 'full_conversation.webm' }] }, new Error('R2 down'));
    const res = await removeSessionRecordings(bucket, [A]);
    expect(res).toEqual({ sessionsProcessed: 0, filesDeleted: 0, failedSessions: [A] });
  });

  it('counts a session with no files as processed', async () => {
    const { bucket, removed } = fakeBucket({});
    expect(await removeSessionRecordings(bucket, [B])).toEqual({ sessionsProcessed: 1, filesDeleted: 0, failedSessions: [] });
    expect(removed).toEqual([]);
  });
});
