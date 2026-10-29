import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import {
  getWeekStart,
  loadLeaderboard,
  WEEK_MS,
} from '../src/lib/leaderboard.ts'

const monday = Date.parse('2026-10-26T00:00:00Z')

function fixture() {
  const sqlite = new DatabaseSync(':memory:')
  sqlite.exec('PRAGMA foreign_keys = ON')
  const directory = new URL('../drizzle/', import.meta.url)
  for (const file of readdirSync(directory)
    .filter((name) => name.endsWith('.sql'))
    .sort()) {
    sqlite.exec(readFileSync(new URL(file, directory), 'utf8'))
  }
  for (let i = 1; i <= 12; i++) {
    sqlite
      .prepare(
        'INSERT INTO user (id, name, email, created_at, updated_at) VALUES (?, ?, ?, 0, 0)',
      )
      .run(`u${i}`, `Player ${i}`, `u${i}@example.com`)
    sqlite
      .prepare(
        'INSERT INTO locations (id, name, latitude, longitude, release_date, created_at, updated_at) VALUES (?, ?, 0, 0, 0, 0, 0)',
      )
      .run(i, `Location ${i}`)
  }
  const db = {
    prepare(sql) {
      let args = []
      return {
        bind(...values) {
          args = values
          return this
        },
        async run() {
          return sqlite.prepare(sql).run(...args)
        },
        async all() {
          return { results: sqlite.prepare(sql).all(...args) }
        },
      }
    },
    async batch(statements) {
      return Promise.all(statements.map((statement) => statement.all()))
    },
  }
  function award(userId, locationId, points, weekStart = monday) {
    sqlite
      .prepare(
        'INSERT INTO point_awards (user_id, location_id, points, earned_at, week_start) VALUES (?, ?, ?, ?, ?)',
      )
      .run(userId, locationId, points, weekStart + 1000, weekStart)
  }
  return { sqlite, db, award }
}

test('UTC weeks start on Monday and roll over at exactly midnight', () => {
  assert.equal(getWeekStart(monday - 1), monday - WEEK_MS)
  assert.equal(getWeekStart(monday), monday)
  assert.equal(getWeekStart(monday + WEEK_MS - 1), monday)
  assert.equal(getWeekStart(monday + WEEK_MS), monday + WEEK_MS)
})

test('personal rank survives the top-ten limit and includes the exact overtake target', async () => {
  const { sqlite, db, award } = fixture()
  try {
    for (let i = 1; i <= 12; i++) award(`u${i}`, 1, (13 - i) * 10)
    const data = await loadLeaderboard(db, 'u12', monday + 2000)
    assert.equal(data.weekly.top.length, 10)
    assert.equal(data.weekly.me.rank, 12)
    assert.equal(data.weekly.me.position, 12)
    assert.equal(data.weekly.me.points, 10)
    assert.equal(data.weekly.me.targetName, 'Player 11')
    assert.equal(data.weekly.me.pointsNeeded, 11)
    assert.equal(
      data.weekly.top.some((row) => row.userId === 'u12'),
      false,
    )
    assert.equal(
      (await loadLeaderboard(db, null, monday + 2000)).weekly.me,
      null,
    )
    assert.equal(
      (await loadLeaderboard(db, 'u1', monday + 2000)).weekly.me.pointsNeeded,
      null,
    )
  } finally {
    sqlite.close()
  }
})

test('tied scores share rank; zero-point users can still see their standing', async () => {
  const { sqlite, db, award } = fixture()
  try {
    award('u1', 1, 20)
    award('u2', 1, 20)
    const tied = await loadLeaderboard(db, 'u2', monday + 2000)
    assert.equal(tied.weekly.me.rank, 1)
    assert.equal(tied.weekly.me.pointsNeeded, 1)
    assert.equal(tied.weekly.me.targetName, 'Player 1')
    const zero = await loadLeaderboard(db, 'u12', monday + 2000)
    assert.equal(zero.weekly.me.rank, 3)
    assert.equal(zero.weekly.me.points, 0)
  } finally {
    sqlite.close()
  }
})

test('weekly rollover preserves all-time points and awards tied winners exactly once', async () => {
  const { sqlite, db, award } = fixture()
  try {
    award('u1', 1, 20)
    award('u2', 1, 20)
    award('u3', 1, 10)
    assert.equal(
      (await loadLeaderboard(db, 'u1', monday + 2000)).myRewards.length,
      0,
    )
    const data = await loadLeaderboard(db, 'u1', monday + WEEK_MS)
    assert.equal(data.weekly.me.points, 0)
    assert.equal(data.allTime.me.points, 20)
    assert.equal(data.winners.length, 2)
    assert.equal(data.myRewards.length, 1)
    assert.equal(data.myRewards[0].reward, 'Weekly winner badge')
    assert.equal(data.myRewards[0].weekStart, monday)
    await Promise.all([
      loadLeaderboard(db, 'u1', monday + WEEK_MS),
      loadLeaderboard(db, 'u2', monday + WEEK_MS),
    ])
    assert.equal(
      sqlite.prepare('SELECT COUNT(*) AS count FROM weekly_rewards').get()
        .count,
      2,
    )
    // Catch up after another scored week and an empty week, without intervening reads.
    award('u3', 2, 10, monday + WEEK_MS)
    const later = await loadLeaderboard(db, 'u3', monday + 3 * WEEK_MS)
    assert.equal(later.myRewards.length, 1)
    assert.equal(later.winners[0].userId, 'u3')
    assert.equal(later.winners[0].weekStart, monday + WEEK_MS)
    assert.equal(
      sqlite.prepare('SELECT COUNT(*) AS count FROM weekly_rewards').get()
        .count,
      3,
    )
  } finally {
    sqlite.close()
  }
})

test('review awards atomically and repeated acceptances cannot double-score a location', () => {
  const { sqlite } = fixture()
  try {
    const insert = sqlite.prepare(`INSERT INTO submissions
      (id, user_id, location_id, status, latitude, longitude, accuracy, photo_key, photo_type, created_at, updated_at)
      VALUES (?, 'u1', 1, 'pending', 0, 0, 1, ?, 'image/png', 0, 0)`)
    insert.run('one', 'one')
    insert.run('two', 'two')
    sqlite.exec("UPDATE submissions SET status = 'rejected' WHERE id = 'two'")
    assert.equal(
      sqlite.prepare('SELECT COUNT(*) AS count FROM point_awards').get().count,
      0,
    )
    sqlite.exec(
      "UPDATE submissions SET route_distance_meters = 1609.344 WHERE id = 'one'",
    )
    const before = Date.now()
    sqlite.exec("UPDATE submissions SET status = 'accepted' WHERE id = 'one'")
    sqlite.exec("UPDATE submissions SET status = 'accepted' WHERE id = 'two'")
    sqlite.exec("UPDATE submissions SET status = 'accepted' WHERE id = 'one'")
    const awards = sqlite.prepare('SELECT * FROM point_awards').all()
    assert.equal(awards.length, 1)
    assert.equal(awards[0].points, 100)
    assert.equal(awards[0].week_start, getWeekStart(before))
    assert.ok(awards[0].earned_at >= before - 1000)
    assert.deepEqual(sqlite.prepare('PRAGMA foreign_key_check').all(), [])
  } finally {
    sqlite.close()
  }
})

test('migration backfills existing accepted locations once, using the earliest review', () => {
  const { sqlite } = fixture()
  try {
    sqlite.exec('DROP TRIGGER award_accepted_submission')
    const insert = sqlite.prepare(`INSERT INTO submissions
      (id, user_id, location_id, status, latitude, longitude, accuracy, photo_key, photo_type, created_at, updated_at)
      VALUES (?, 'u1', 1, ?, 0, 0, 1, ?, 'image/png', 0, ?)`)
    insert.run('one', 'accepted', 'one', monday + 1000)
    insert.run('two', 'accepted', 'two', monday + WEEK_MS)
    insert.run('three', 'rejected', 'three', monday)
    sqlite.exec(
      readFileSync(
        new URL('../drizzle/0007_leaderboard_scoring.sql', import.meta.url),
        'utf8',
      ),
    )
    const awards = sqlite.prepare('SELECT * FROM point_awards').all()
    assert.equal(awards.length, 1)
    assert.equal(awards[0].earned_at, monday + 1000)
    assert.equal(awards[0].week_start, monday)
  } finally {
    sqlite.close()
  }
})

test('route mileage rounds down and zero-mile acceptances cannot score again or win a week', async () => {
  const { sqlite, db } = fixture()
  try {
    const insert = sqlite.prepare(`INSERT INTO submissions
      (id, user_id, location_id, status, latitude, longitude, accuracy, photo_key, photo_type, created_at, updated_at, route_distance_meters)
      VALUES (?, 'u1', ?, 'pending', 0, 0, 1, ?, 'image/png', 0, 0, ?)`)
    for (const [id, location, meters] of [
      ['zero', 1, 0],
      ['short', 2, 16.09343],
      ['exact', 3, 16.09344],
      ['fraction', 4, 160.9344 + 8],
    ]) {
      insert.run(id, location, id, meters)
      sqlite
        .prepare("UPDATE submissions SET status = 'accepted' WHERE id = ?")
        .run(id)
    }
    assert.deepEqual(
      sqlite
        .prepare(
          'SELECT location_id, points FROM point_awards ORDER BY location_id',
        )
        .all()
        .map((row) => ({ ...row })),
      [
        { location_id: 1, points: 0 },
        { location_id: 2, points: 0 },
        { location_id: 3, points: 1 },
        { location_id: 4, points: 10 },
      ],
    )
    insert.run('duplicate', 1, 'duplicate', 1609.344)
    sqlite.exec(
      "UPDATE submissions SET status = 'accepted' WHERE id = 'duplicate'",
    )
    assert.equal(
      sqlite
        .prepare('SELECT points FROM point_awards WHERE location_id = 1')
        .get().points,
      0,
    )
    sqlite.exec('DELETE FROM point_awards WHERE points > 0')
    const future = Date.now() + 2 * WEEK_MS
    assert.equal((await loadLeaderboard(db, 'u1', future)).winners.length, 0)
  } finally {
    sqlite.close()
  }
})

test('mileage migration preserves historical awards and reward history', () => {
  const sqlite = new DatabaseSync(':memory:')
  try {
    const directory = new URL('../drizzle/', import.meta.url)
    for (const file of readdirSync(directory)
      .filter((name) => name.endsWith('.sql') && name < '0008')
      .sort()) {
      sqlite.exec(readFileSync(new URL(file, directory), 'utf8'))
    }
    sqlite.exec(`
      INSERT INTO user (id, name, email, created_at, updated_at) VALUES ('a', 'A', 'a@example.com', 0, 0);
      INSERT INTO locations (id, name, latitude, longitude, release_date, created_at, updated_at) VALUES (1, 'A', 0, 0, 0, 0, 0);
      INSERT INTO point_awards (user_id, location_id, points, earned_at, week_start) VALUES ('a', 1, 10, 123, 0);
      INSERT INTO weekly_rewards (user_id, week_start, points) VALUES ('a', 0, 10);
    `)
    sqlite.exec(
      readFileSync(new URL('0008_mileage_scoring.sql', directory), 'utf8'),
    )
    assert.equal(
      sqlite.prepare('SELECT points, earned_at FROM point_awards').get().points,
      10,
    )
    assert.equal(
      sqlite.prepare('SELECT points, earned_at FROM point_awards').get()
        .earned_at,
      123,
    )
    assert.equal(
      sqlite.prepare('SELECT points FROM weekly_rewards').get().points,
      10,
    )
    assert.deepEqual(sqlite.prepare('PRAGMA foreign_key_check').all(), [])
  } finally {
    sqlite.close()
  }
})

test('upgrading main preserves legacy trip totals and new approvals use the common ledger', () => {
  const sqlite = new DatabaseSync(':memory:')
  try {
    const directory = new URL('../drizzle/', import.meta.url)
    const files = readdirSync(directory)
      .filter((name) => name.endsWith('.sql'))
      .sort()
    for (const file of files.filter((name) => name < '0006'))
      sqlite.exec(readFileSync(new URL(file, directory), 'utf8'))
    sqlite.exec(`
      INSERT INTO user (id, name, email, created_at, updated_at) VALUES ('a', 'A', 'a@example.com', 0, 0);
      INSERT INTO locations (id, name, latitude, longitude, release_date, created_at, updated_at)
        VALUES (1, 'One', 0, 0, 0, 0, 0), (2, 'Two', 0, 0, 0, 0, 0);
      INSERT INTO trips (id, user_id, latitude, longitude, created_at, ended_at) VALUES ('old', 'a', 0, 0, 0, 1), ('current', 'a', 0, 0, 0, NULL);
      INSERT INTO trip_locations (trip_id, location_id, distance_meters, cumulative_meters, points)
        VALUES ('old', 1, 1609.344, 1609.344, 100), ('current', 2, 160.9344, 160.9344, 10);
      INSERT INTO submissions (id, user_id, location_id, trip_id, status, latitude, longitude, accuracy, photo_key, photo_type, created_at, updated_at)
        VALUES ('old', 'a', 1, 'old', 'accepted', 0, 0, 1, 'old', 'image/png', 0, 0),
          ('pending', 'a', 2, 'current', 'pending', 0, 0, 1, 'pending', 'image/png', 0, 0);
    `)
    for (const file of files.filter((name) => name >= '0006'))
      sqlite.exec(readFileSync(new URL(file, directory), 'utf8'))
    assert.equal(
      sqlite.prepare('SELECT SUM(points) AS total FROM point_awards').get()
        .total,
      100,
    )
    sqlite.exec(
      "UPDATE submissions SET status = 'accepted' WHERE id = 'pending'",
    )
    assert.equal(
      sqlite.prepare('SELECT SUM(points) AS total FROM point_awards').get()
        .total,
      110,
    )
    assert.equal(sqlite.prepare('PRAGMA foreign_key_check').all().length, 0)
  } finally {
    sqlite.close()
  }
})
