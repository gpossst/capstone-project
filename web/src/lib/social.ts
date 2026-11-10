// Confirmed visits count places once, even when multiple photos were accepted.
export const confirmedVisitsSql = `
  SELECT DISTINCT s.user_id, s.location_id
  FROM submissions s JOIN locations l ON l.id = s.location_id
  WHERE s.status = 'accepted' AND l.release_date <= ?`

export const profileStatsSql = `
  WITH visits AS (${confirmedVisitsSql})
  SELECT u.id, u.name,
    (SELECT COUNT(*) FROM visits v WHERE v.user_id = u.id) AS visitCount,
    COALESCE((SELECT SUM(p.points) FROM point_awards p WHERE p.user_id = u.id), 0) AS points
  FROM user u`

export function validateUserId(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 128) {
    throw new Error('Choose a valid profile.')
  }
  return value
}

export function validateFriendAction(value: unknown) {
  const input = value as { userId?: unknown; action?: unknown } | null
  const userId = validateUserId(input?.userId)
  if (
    typeof input?.action !== 'string' ||
    !['request', 'accept', 'remove'].includes(input.action)
  ) {
    throw new Error('Choose a valid friend action.')
  }
  return { userId, action: input.action as 'request' | 'accept' | 'remove' }
}

export function rankFriends<
  T extends { id: string; name: string; points: number },
>(people: T[]) {
  let rank = 0
  return [...people]
    .sort(
      (a, b) =>
        b.points - a.points ||
        a.name.localeCompare(b.name) ||
        a.id.localeCompare(b.id),
    )
    .map((person, index, sorted) => {
      if (index === 0 || person.points !== sorted[index - 1].points)
        rank = index + 1
      return { ...person, rank }
    })
}

export async function updateFriendship(
  db: D1Database,
  viewerId: string,
  data: ReturnType<typeof validateFriendAction>,
) {
  if (viewerId === data.userId)
    throw new Error('You cannot add yourself as a friend.')
  const [first, second] = [viewerId, data.userId].sort()
  if (data.action === 'request') {
    const target = await db
      .prepare('SELECT id FROM user WHERE id = ?')
      .bind(data.userId)
      .first()
    if (!target) throw new Error('This profile no longer exists.')
    await db
      .prepare(
        `INSERT INTO friendships (user_id, friend_id, requested_by, status)
      VALUES (?, ?, ?, 'pending') ON CONFLICT(user_id, friend_id) DO NOTHING`,
      )
      .bind(first, second, viewerId)
      .run()
  } else if (data.action === 'accept') {
    const result = await db
      .prepare(
        `UPDATE friendships SET status = 'accepted'
      WHERE user_id = ? AND friend_id = ? AND requested_by <> ? AND status = 'pending'`,
      )
      .bind(first, second, viewerId)
      .run()
    if (!result.meta.changes)
      throw new Error(
        'This request is no longer available. Refresh and try again.',
      )
  } else {
    await db
      .prepare('DELETE FROM friendships WHERE user_id = ? AND friend_id = ?')
      .bind(first, second)
      .run()
  }
  return { ok: true }
}

export const comparePlacesSql = `WITH visits AS (${confirmedVisitsSql})
  SELECT l.id, l.name,
    EXISTS(SELECT 1 FROM visits WHERE user_id = ? AND location_id = l.id) AS theirs,
    EXISTS(SELECT 1 FROM visits WHERE user_id = ? AND location_id = l.id) AS yours
  FROM locations l WHERE l.id IN (SELECT location_id FROM visits WHERE user_id = ? OR user_id = ?)
  ORDER BY l.name, l.id`

// Each place the user visited, with their latest accepted photo of it.
export const visitedPhotosSql = `SELECT * FROM (
  SELECT l.id, l.name, l.latitude, l.longitude,
    (SELECT s.id FROM submissions s
      WHERE s.location_id = l.id AND s.user_id = ?1 AND s.status = 'accepted'
      ORDER BY s.created_at DESC, s.id DESC LIMIT 1) AS photoId
  FROM locations l WHERE l.release_date <= ?2
) WHERE photoId IS NOT NULL ORDER BY name, id`

// Photos tie a person to where and when they were; only the owner and
// accepted friends see them. Everyone else gets plain place markers.
export function visiblePhotos<T extends { photoId: string | null }>(
  rows: T[],
  canSeePhotos: boolean,
): T[] {
  return canSeePhotos ? rows : rows.map((row) => ({ ...row, photoId: null }))
}

export const friendRankingsSql = `${profileStatsSql} WHERE u.id = ? OR u.id IN (
  SELECT CASE WHEN user_id = ? THEN friend_id ELSE user_id END FROM friendships
  WHERE (user_id = ? OR friend_id = ?) AND status = 'accepted')`
