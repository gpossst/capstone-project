export type Ranking = {
  userId: string
  name: string
  points: number
  rank: number
  position: number
  targetName: string | null
  pointsNeeded: number | null
}

// Rank the entire field before selecting the top ten and the signed-in user.
const rankingSql = `
  WITH scores AS (
    SELECT u.id AS userId, u.name, COALESCE(SUM(p.points), 0) AS points
    FROM user u LEFT JOIN point_awards p ON p.user_id = u.id AND p.earned_at < ?1
    GROUP BY u.id
  ), ranked AS (
    SELECT *, RANK() OVER (ORDER BY points DESC) AS rank,
      ROW_NUMBER() OVER (ORDER BY points DESC, userId) AS position
    FROM scores
  ), targets AS (
    SELECT *, (
      SELECT opponent.userId FROM scores opponent
      WHERE opponent.userId != ranked.userId AND opponent.points >= ranked.points
      ORDER BY opponent.points, opponent.userId LIMIT 1
    ) AS targetId FROM ranked
    WHERE position <= 10 OR userId = ?2
  )
  SELECT t.userId, t.name, t.points, t.rank, t.position,
    opponent.name AS targetName, opponent.points - t.points + 1 AS pointsNeeded
  FROM targets t LEFT JOIN scores opponent ON opponent.userId = t.targetId
  ORDER BY t.position`

export async function loadLeaderboard(
  db: D1Database,
  userId: string | null,
  now = Date.now(),
) {
  const { results } = await db
    .prepare(rankingSql)
    .bind(now, userId)
    .all<Ranking>()
  return {
    top: results.filter((row) => row.position <= 10),
    me: results.find((row) => row.userId === userId) ?? null,
    signedIn: userId !== null,
  }
}

export const pointsTotalSql = `SELECT COALESCE(SUM(points), 0) AS points
  FROM point_awards WHERE user_id = ?1`

export const publicUsersSql = `SELECT u.id, u.name,
  (SELECT COALESCE(SUM(p.points), 0) FROM point_awards p WHERE p.user_id = u.id) AS points
  FROM user u`
