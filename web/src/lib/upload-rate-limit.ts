export const UPLOAD_ATTEMPT_LIMIT = 5
export const UPLOAD_WINDOW_MS = 10 * 60 * 1000

// One upsert reserves the attempt atomically across concurrent Worker requests.
export async function reserveUploadAttempt(
  db: D1Database,
  userId: string,
  now = Date.now(),
): Promise<number> {
  const result = await db
    .prepare(
      `INSERT INTO upload_rate_limits (user_id, count, window_started_at)
       VALUES (?1, 1, ?2)
       ON CONFLICT(user_id) DO UPDATE SET
         count = CASE WHEN window_started_at <= ?3 THEN 1 ELSE min(count + 1, ?4) END,
         window_started_at = CASE WHEN window_started_at <= ?3 THEN ?2 ELSE window_started_at END
       RETURNING count, window_started_at`,
    )
    .bind(userId, now, now - UPLOAD_WINDOW_MS, UPLOAD_ATTEMPT_LIMIT + 1)
    .first<{ count: number; window_started_at: number }>()
  if (!result)
    throw new Error('Unable to check upload limits. Try again later.')
  return result.count > UPLOAD_ATTEMPT_LIMIT
    ? Math.max(
        1,
        Math.ceil((result.window_started_at + UPLOAD_WINDOW_MS - now) / 1000),
      )
    : 0
}
