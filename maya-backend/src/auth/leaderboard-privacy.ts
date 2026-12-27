import { createHash } from 'node:crypto';

/** Other learners' account ids never leave the server; the hash only keeps list rows distinct. */
export function hideLeaderboardIds<T extends { entries: any[] }>(board: T): T {
  return {
    ...board,
    entries: board.entries.map((e) =>
      e.isCurrentUser ? e : { ...e, userId: `learner-${createHash('sha256').update(String(e.userId)).digest('hex').slice(0, 16)}` },
    ),
  };
}
