import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import {
  comparePlacesSql,
  friendRankingsSql,
  profileStatsSql,
  rankFriends,
  updateFriendship,
  validateFriendAction,
  validateUserId,
  visiblePhotos,
  visitedPhotosSql,
} from '../src/lib/social.ts'

function database() {
  const sqlite = new DatabaseSync(':memory:')
  sqlite.exec('PRAGMA foreign_keys = ON')
  const migrations = new URL('../drizzle/', import.meta.url)
  for (const file of readdirSync(migrations)
    .filter((name) => name.endsWith('.sql'))
    .sort()) {
    sqlite.exec(readFileSync(new URL(file, migrations), 'utf8'))
  }
  for (const id of ['a', 'b', 'c'])
    sqlite
      .prepare(
        'INSERT INTO user (id, name, email, created_at, updated_at) VALUES (?, ?, ?, 0, 0)',
      )
      .run(id, id.toUpperCase(), `${id}@example.com`)
  const db = {
    prepare(sql) {
      const stmt = sqlite.prepare(sql)
      return {
        bind(...args) {
          return {
            async first() {
              return stmt.get(...args) ?? null
            },
            async run() {
              return { meta: stmt.run(...args) }
            },
          }
        },
      }
    },
  }
  return { sqlite, db }
}

test('friend requests require recipient acceptance and only participants can remove them', async () => {
  const { sqlite, db } = database()
  try {
    const action = (viewer, userId, action) =>
      updateFriendship(db, viewer, validateFriendAction({ userId, action }))
    await assert.rejects(action('a', 'a', 'request'), /yourself/)
    await assert.rejects(action('a', 'missing', 'request'), /no longer exists/)
    await action('b', 'a', 'request')
    await action('b', 'a', 'request')
    await action('a', 'b', 'request')
    assert.equal(
      sqlite.prepare('SELECT COUNT(*) AS n FROM friendships').get().n,
      1,
    )
    await assert.rejects(action('b', 'a', 'accept'), /no longer available/)
    await assert.rejects(action('c', 'a', 'accept'), /no longer available/)
    await action('c', 'a', 'remove')
    assert.equal(
      sqlite.prepare('SELECT status FROM friendships').get().status,
      'pending',
    )
    await action('a', 'b', 'accept')
    assert.equal(
      sqlite.prepare('SELECT status FROM friendships').get().status,
      'accepted',
    )
    await assert.rejects(action('a', 'b', 'accept'), /no longer available/)
    await action('b', 'a', 'remove')
    assert.equal(
      sqlite.prepare('SELECT COUNT(*) AS n FROM friendships').get().n,
      0,
    )
    await action('a', 'b', 'request')
    sqlite.prepare("DELETE FROM user WHERE id = 'b'").run()
    assert.equal(
      sqlite.prepare('SELECT COUNT(*) AS n FROM friendships').get().n,
      0,
    )
  } finally {
    sqlite.close()
  }
})

test('public stats count distinct accepted released places and expose only public fields', () => {
  const { sqlite } = database()
  try {
    sqlite.exec(`INSERT INTO locations (id, name, latitude, longitude, release_date, created_at, updated_at)
      VALUES (1, 'Shared', 0, 0, 0, 0, 0), (2, 'Pending', 0, 0, 0, 0, 0), (3, 'Unreleased', 0, 0, 999999, 0, 0);
      INSERT INTO point_awards (user_id, location_id, points, earned_at, week_start) VALUES ('a', 1, 10, 0, 0);`)
    const insert =
      sqlite.prepare(`INSERT INTO submissions (id, user_id, location_id, status, latitude, longitude, accuracy, photo_key, photo_type, created_at, updated_at)
      VALUES (?, ?, ?, ?, 0, 0, 5, ?, 'image/png', 0, 0)`)
    for (const [id, user, location, status] of [
      ['1', 'a', 1, 'accepted'],
      ['2', 'a', 1, 'accepted'],
      ['3', 'a', 2, 'pending'],
      ['4', 'a', 2, 'rejected'],
      ['5', 'a', 3, 'accepted'],
      ['6', 'b', 1, 'accepted'],
    ]) {
      insert.run(id, user, location, status, id)
    }
    const rows = sqlite.prepare(profileStatsSql + ' ORDER BY u.id').all(100)
    assert.deepEqual(
      sqlite
        .prepare(comparePlacesSql)
        .all(100, 'a', 'b', 'a', 'b')
        .map((r) => ({ ...r })),
      [{ id: 1, name: 'Shared', theirs: 1, yours: 1 }],
    )
    assert.deepEqual(
      sqlite
        .prepare(comparePlacesSql)
        .all(100, 'a', null, 'a', null)
        .map((r) => ({ ...r })),
      [{ id: 1, name: 'Shared', theirs: 1, yours: 0 }],
    )
    assert.deepEqual(
      rows.map((r) => ({ ...r })),
      [
        { id: 'a', name: 'A', visitCount: 1, points: 10 },
        { id: 'b', name: 'B', visitCount: 1, points: 0 },
        { id: 'c', name: 'C', visitCount: 0, points: 0 },
      ],
    )
  } finally {
    sqlite.close()
  }
})

test('rankings share tied ranks and validate untrusted input', () => {
  const people = [
    { id: 'a', name: 'A', points: 10 },
    { id: 'b', name: 'B', points: 20 },
    { id: 'c', name: 'C', points: 20 },
    { id: 'd', name: 'D', points: 0 },
  ]
  assert.deepEqual(
    rankFriends(people).map(({ id, rank }) => [id, rank]),
    [
      ['b', 1],
      ['c', 1],
      ['a', 3],
      ['d', 4],
    ],
  )
  assert.equal(people[0].id, 'a')
  for (const id of [null, {}, '', ' ', 'x'.repeat(129)])
    assert.throws(() => validateUserId(id))
  for (const input of [null, {}, { userId: 'a', action: 'delete-all' }])
    assert.throws(() => validateFriendAction(input))
})

test('comparisons separate shared and exclusive places; rankings exclude pending requests', async () => {
  const { sqlite, db } = database()
  try {
    sqlite.exec(`INSERT INTO locations (id, name, latitude, longitude, release_date, created_at, updated_at)
      VALUES (1, 'Shared', 0, 0, 0, 0, 0), (2, 'Only A', 0, 0, 0, 0, 0), (3, 'Only B', 0, 0, 0, 0, 0);
      INSERT INTO submissions (id, user_id, location_id, status, latitude, longitude, accuracy, photo_key, photo_type, created_at, updated_at)
      VALUES ('1', 'a', 1, 'accepted', 0, 0, 5, '1', 'image/png', 0, 0),
      ('2', 'b', 1, 'accepted', 0, 0, 5, '2', 'image/png', 0, 0),
      ('3', 'a', 2, 'accepted', 0, 0, 5, '3', 'image/png', 0, 0),
      ('4', 'b', 3, 'accepted', 0, 0, 5, '4', 'image/png', 0, 0);`)
    assert.deepEqual(
      sqlite
        .prepare(comparePlacesSql)
        .all(100, 'b', 'a', 'b', 'a')
        .map((r) => [r.id, r.theirs, r.yours]),
      [
        [2, 0, 1],
        [3, 1, 0],
        [1, 1, 1],
      ],
    )
    await updateFriendship(db, 'a', { userId: 'b', action: 'request' })
    await updateFriendship(db, 'c', { userId: 'a', action: 'request' })
    const ids = () =>
      sqlite
        .prepare(friendRankingsSql)
        .all(100, 'a', 'a', 'a', 'a')
        .map((r) => r.id)
        .sort()
    assert.deepEqual(ids(), ['a'])
    await updateFriendship(db, 'b', { userId: 'a', action: 'accept' })
    assert.deepEqual(ids(), ['a', 'b'])
    await updateFriendship(db, 'a', { userId: 'b', action: 'remove' })
    assert.deepEqual(ids(), ['a'])
  } finally {
    sqlite.close()
  }
})

test('visited photos pick the latest accepted photo per released place', () => {
  const { sqlite } = database()
  try {
    sqlite.exec(`INSERT INTO locations (id, name, latitude, longitude, release_date, created_at, updated_at)
      VALUES (1, 'Drillfield', 37.2, -80.4, 0, 0, 0), (2, 'Pending', 0, 0, 0, 0, 0), (3, 'Unreleased', 0, 0, 999, 0, 0);
      INSERT INTO submissions (id, user_id, location_id, status, latitude, longitude, accuracy, photo_key, photo_type, created_at, updated_at)
      VALUES ('old', 'a', 1, 'accepted', 0, 0, 5, 'k1', 'image/png', 1, 0),
      ('new', 'a', 1, 'accepted', 0, 0, 5, 'k2', 'image/png', 2, 0),
      ('newest-rejected', 'a', 1, 'rejected', 0, 0, 5, 'k3', 'image/png', 3, 0),
      ('other-user', 'b', 1, 'accepted', 0, 0, 5, 'k4', 'image/png', 9, 0),
      ('pending', 'a', 2, 'pending', 0, 0, 5, 'k5', 'image/png', 0, 0),
      ('hidden', 'a', 3, 'accepted', 0, 0, 5, 'k6', 'image/png', 0, 0);`)
    assert.deepEqual(
      sqlite
        .prepare(visitedPhotosSql)
        .all('a', 100)
        .map((r) => ({ ...r })),
      [
        {
          id: 1,
          name: 'Drillfield',
          latitude: 37.2,
          longitude: -80.4,
          photoId: 'new',
        },
      ],
    )
  } finally {
    sqlite.close()
  }
})

test('only the owner and accepted friends receive photo IDs', () => {
  const rows = [{ id: 1, name: 'Drillfield', photoId: 'secret' }]
  assert.deepEqual(visiblePhotos(rows, true), rows)
  assert.deepEqual(visiblePhotos(rows, false), [
    { id: 1, name: 'Drillfield', photoId: null },
  ])
  assert.equal(rows[0].photoId, 'secret')
})
