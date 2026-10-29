import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { submissionNotificationsSql } from '../src/lib/notifications.ts'

test('review decisions appear in the owner’s notifications, newest first, without pending or other users’ submissions', () => {
  const sqlite = new DatabaseSync(':memory:')
  try {
    sqlite.exec('PRAGMA foreign_keys = ON')
    const migrations = new URL('../drizzle/', import.meta.url)
    for (const file of readdirSync(migrations)
      .filter((name) => name.endsWith('.sql'))
      .sort()) {
      sqlite.exec(readFileSync(new URL(file, migrations), 'utf8'))
    }
    for (const id of ['owner', 'other', 'empty']) {
      sqlite
        .prepare(
          'INSERT INTO user (id, name, email, created_at, updated_at) VALUES (?, ?, ?, 0, 0)',
        )
        .run(id, id, `${id}@example.com`)
    }
    sqlite.exec(
      "INSERT INTO locations (id, name, latitude, longitude, release_date, created_at, updated_at) VALUES (1, 'Campus fountain', 0, 0, 0, 0, 0)",
    )
    for (const [id, userId] of [
      ['accepted', 'owner'],
      ['rejected', 'owner'],
      ['pending', 'owner'],
      ['private', 'other'],
    ]) {
      sqlite
        .prepare(
          `INSERT INTO submissions (id, user_id, location_id, latitude, longitude, accuracy, photo_key, photo_type, created_at, updated_at)
        VALUES (?, ?, 1, 0, 0, 5, ?, 'image/png', 0, 0)`,
        )
        .run(id, userId, id)
    }
    const notifications = (userId) =>
      sqlite
        .prepare(submissionNotificationsSql)
        .all(userId)
        .map((row) => ({ ...row }))
    assert.deepEqual(notifications('owner'), [])
    sqlite
      .prepare(
        "UPDATE submissions SET status = 'accepted', updated_at = 100 WHERE id = 'accepted'",
      )
      .run()
    assert.equal(notifications('owner')[0].status, 'accepted')
    sqlite
      .prepare(
        "UPDATE submissions SET status = 'rejected', review_note = ?, updated_at = 200 WHERE id = 'rejected'",
      )
      .run('Please include the fountain.')
    sqlite
      .prepare(
        "UPDATE submissions SET status = 'rejected', review_note = 'Private note', updated_at = 300 WHERE id = 'private'",
      )
      .run()
    assert.deepEqual(notifications('owner'), [
      {
        id: 'rejected',
        locationName: 'Campus fountain',
        status: 'rejected',
        reviewNote: 'Please include the fountain.',
        reviewedAt: 200,
      },
      {
        id: 'accepted',
        locationName: 'Campus fountain',
        status: 'accepted',
        reviewNote: null,
        reviewedAt: 100,
      },
    ])
    assert.deepEqual(notifications('empty'), [])
    assert.deepEqual(
      notifications('other').map((row) => row.id),
      ['private'],
    )
  } finally {
    sqlite.close()
  }
})
