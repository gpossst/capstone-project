export const WEEK_MS = 7 * 24 * 60 * 60 * 1000

export function getWeekStart(now: number): number {
  const date = new Date(now)
  date.setUTCHours(0, 0, 0, 0)
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7))
  return date.getTime()
}

export type Ranking = {
  userId: string
  name: string
  points: number
  rank: number
  position: number
  targetName: string | null
  pointsNeeded: number | null
}

export type WeeklyReward = {
  userId: string
  name: string
  weekStart: number
  points: number
  reward: string
}

// Rank the entire field before selecting the top ten and the signed-in user.
const rankingSql = `
  WITH scores AS (
    SELECT u.id AS userId, u.name, COALESCE(SUM(p.points), 0) AS points
    FROM user u LEFT JOIN point_awards p ON p.user_id = u.id
      AND p.earned_at < ?2 AND (?1 IS NULL OR p.week_start = ?1)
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
    WHERE position <= 10 OR userId = ?3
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
  const weekStart = getWeekStart(now)
  // Catch up every completed week, including weeks without any leaderboard visits.
  // The unique index makes simultaneous requests and refreshes idempotent.
  await db
    .prepare(
      `
    INSERT INTO weekly_rewards (user_id, week_start, points)
    SELECT user_id, week_start, points FROM (
      SELECT user_id, week_start, SUM(points) AS points,
        RANK() OVER (PARTITION BY week_start ORDER BY SUM(points) DESC) AS rank
      FROM point_awards WHERE week_start < ?1 GROUP BY week_start, user_id HAVING SUM(points) > 0
    ) WHERE rank = 1
    ON CONFLICT(week_start, user_id) DO NOTHING
  `,
    )
    .bind(weekStart)
    .run()

  const [weekly, allTime, rewards, myRewards] = await db.batch([
    db.prepare(rankingSql).bind(weekStart, now, userId),
    db.prepare(rankingSql).bind(null, now, userId),
    db.prepare(`
      SELECT r.user_id AS userId, u.name, r.week_start AS weekStart, r.points, r.reward
      FROM weekly_rewards r JOIN user u ON u.id = r.user_id
      WHERE r.week_start = (SELECT MAX(week_start) FROM weekly_rewards)
      ORDER BY r.user_id
    `),
    db
      .prepare(
        `
      SELECT r.user_id AS userId, u.name, r.week_start AS weekStart, r.points, r.reward
      FROM weekly_rewards r JOIN user u ON u.id = r.user_id
      WHERE r.user_id = ?1 ORDER BY r.week_start DESC
    `,
      )
      .bind(userId),
  ])
  function rankings(rows: Array<Ranking>) {
    return {
      top: rows.filter((row) => row.position <= 10),
      me: rows.find((row) => row.userId === userId) ?? null,
    }
  }
  return {
    weekStart,
    resetsAt: weekStart + WEEK_MS,
    weekly: rankings(weekly.results as Array<Ranking>),
    allTime: rankings(allTime.results as Array<Ranking>),
    winners: rewards.results as Array<WeeklyReward>,
    myRewards: myRewards.results as Array<WeeklyReward>,
    signedIn: userId !== null,
  }
}

export const pointsTotalSql = `SELECT COALESCE(SUM(points), 0) AS points
  FROM point_awards WHERE user_id = ?1`

export const publicUsersSql = `SELECT u.id, u.name,
  (SELECT COALESCE(SUM(p.points), 0) FROM point_awards p WHERE p.user_id = u.id) AS points
  FROM user u`
