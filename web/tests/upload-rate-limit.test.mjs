import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import {
  reserveUploadAttempt,
  UPLOAD_ATTEMPT_LIMIT,
  UPLOAD_WINDOW_MS,
} from '../src/lib/upload-rate-limit.ts'

function database(t) {
  const sqlite = new DatabaseSync(':memory:')
  sqlite.exec(
    'CREATE TABLE upload_rate_limits (user_id TEXT PRIMARY KEY, count INTEGER NOT NULL, window_started_at INTEGER NOT NULL); CREATE TABLE rate_limit (id TEXT PRIMARY KEY, key TEXT NOT NULL UNIQUE, count INTEGER NOT NULL, last_request INTEGER NOT NULL)',
  )
  t.after(() => sqlite.close())
  // Execute the production statement against real SQLite, with D1's call shape.
  return {
    prepare(sql) {
      return {
        bind(...args) {
          return {
            async first() {
              return sqlite.prepare(sql).get(...args)
            },
          }
        },
      }
    },
  }
}

test('only five concurrent attempts can reserve a slot for the same user', async (t) => {
  const db = database(t)
  const results = await Promise.all(
    Array.from({ length: 20 }, () =>
      reserveUploadAttempt(db, 'user-a', 1_000_000),
    ),
  )
  assert.equal(
    results.filter((retryAfter) => retryAfter === 0).length,
    UPLOAD_ATTEMPT_LIMIT,
  )
  assert.equal(results.filter((retryAfter) => retryAfter === 600).length, 15)
})

test('denials do not extend the window, and the exact expiry resets it', async (t) => {
  const db = database(t)
  const now = 1_000_000
  for (let i = 0; i < UPLOAD_ATTEMPT_LIMIT; i++)
    assert.equal(await reserveUploadAttempt(db, 'user-a', now), 0)
  assert.equal(await reserveUploadAttempt(db, 'user-a', now + 60_000), 540)
  assert.equal(
    await reserveUploadAttempt(db, 'user-a', now + UPLOAD_WINDOW_MS - 1),
    1,
  )
  assert.equal(
    await reserveUploadAttempt(db, 'user-a', now + UPLOAD_WINDOW_MS),
    0,
  )
})

test('upload limits are per user and unaffected by auth counter cleanup', async (t) => {
  const db = database(t)
  for (let i = 0; i < 6; i++)
    await reserveUploadAttempt(db, 'user-a', 1_000_000)
  assert.equal(await reserveUploadAttempt(db, 'user-b', 1_000_000), 0)
  await db
    .prepare('INSERT INTO rate_limit VALUES (?, ?, ?, ?)')
    .bind('auth-counter', 'auth-counter', 100, 1_000_000)
    .first()
  await db
    .prepare('DELETE FROM rate_limit WHERE last_request < ?')
    .bind(1_100_000)
    .first()
  assert.equal(await reserveUploadAttempt(db, 'user-a', 1_100_000), 500)
})

test('database errors fail closed', async () => {
  await assert.rejects(
    reserveUploadAttempt(
      {
        prepare() {
          throw new Error('D1 unavailable')
        },
      },
      'user-a',
    ),
    /D1 unavailable/,
  )
})
