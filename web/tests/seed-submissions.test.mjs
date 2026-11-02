import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { buildSeed } from '../scripts/seed-submissions.mjs'
import { POINTS_TOTAL_SQL } from '../src/lib/trips.ts'

test('demo seed preserves history on reruns and awards only accepted points', () => {
  const db = new DatabaseSync(':memory:')
  try {
    db.exec('PRAGMA foreign_keys = ON')
    const migrations = new URL('../drizzle/', import.meta.url)
    for (const file of readdirSync(migrations)
      .filter((name) => name.endsWith('.sql'))
      .sort()) {
      db.exec(readFileSync(new URL(file, migrations), 'utf8'))
    }
    db.exec(
      "INSERT INTO user (id, name, email, created_at, updated_at) VALUES ('owner', 'Owner', 'owner@example.com', 0, 0), ('other', 'Other', 'other@example.com', 0, 0)",
    )
    db.exec(
      readFileSync(new URL('../seeds/blacksburg.sql', import.meta.url), 'utf8'),
    )
    const locations = db
      .prepare('SELECT * FROM locations ORDER BY id LIMIT 6')
      .all()
    db.exec(buildSeed('owner', locations, Date.now()))
    const original = db.prepare('SELECT * FROM submissions ORDER BY id').all()
    db.exec(buildSeed('owner', locations, Date.now() + 3600000))
    assert.deepEqual(
      db.prepare('SELECT * FROM submissions ORDER BY id').all(),
      original,
    )
    assert.deepEqual(
      db
        .prepare(
          'SELECT status, COUNT(*) AS count FROM submissions GROUP BY status ORDER BY status',
        )
        .all()
        .map((row) => ({ ...row })),
      [
        { status: 'accepted', count: 2 },
        { status: 'pending', count: 2 },
        { status: 'rejected', count: 2 },
      ],
    )
    assert.equal(db.prepare(POINTS_TOTAL_SQL).get('owner').points, 232)
    assert.equal(db.prepare(POINTS_TOTAL_SQL).get('other').points, 0)
    assert.equal(
      db
        .prepare('SELECT COUNT(*) AS count FROM trips WHERE ended_at IS NULL')
        .get().count,
      0,
    )
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [])
  } finally {
    db.close()
  }
})
