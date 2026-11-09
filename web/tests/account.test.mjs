import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import {
  updateVenmoUsername,
  validateVenmoUsername,
} from '../src/lib/account.ts'

test('Venmo usernames are trimmed, optional, and validated', () => {
  assert.equal(validateVenmoUsername(' Hokie_Bird-1 '), 'Hokie_Bird-1')
  assert.equal(validateVenmoUsername('@hokiebird'), 'hokiebird')
  assert.equal(validateVenmoUsername(''), null)
  assert.equal(validateVenmoUsername('   '), null)
  assert.equal(validateVenmoUsername('@'), null)
  for (const value of [
    null,
    {},
    123,
    'abcd',
    'a'.repeat(31),
    'person@example.com',
    'hokie bird',
    'hokie.bird',
    '@@hokiebird',
  ]) {
    assert.throws(() => validateVenmoUsername(value), /valid Venmo username/)
  }
})

test('Venmo usernames persist, can be changed or cleared, and only update the specified account', async () => {
  const sqlite = new DatabaseSync(':memory:')
  try {
    const migrations = new URL('../drizzle/', import.meta.url)
    for (const file of readdirSync(migrations)
      .filter((name) => name.endsWith('.sql'))
      .sort()) {
      sqlite.exec(readFileSync(new URL(file, migrations), 'utf8'))
    }
    for (const id of ['a', 'b']) {
      sqlite
        .prepare(
          'INSERT INTO user (id, name, email, created_at, updated_at) VALUES (?, ?, ?, 0, 0)',
        )
        .run(id, id, `${id}@example.com`)
    }
    const db = {
      prepare(sql) {
        return {
          bind(...args) {
            return {
              async run() {
                return sqlite.prepare(sql).run(...args)
              },
            }
          },
        }
      },
    }
    const username = (id) =>
      sqlite.prepare('SELECT venmo_username FROM user WHERE id = ?').get(id)
        .venmo_username
    assert.equal(username('a'), null)
    await updateVenmoUsername(db, 'a', validateVenmoUsername(' @hokiebird '))
    assert.equal(username('a'), 'hokiebird')
    assert.equal(username('b'), null)
    assert.equal(
      sqlite.prepare("SELECT email FROM user WHERE id = 'a'").get().email,
      'a@example.com',
    )
    await updateVenmoUsername(db, 'a', validateVenmoUsername('other_name'))
    assert.equal(username('a'), 'other_name')
    await updateVenmoUsername(db, 'a', validateVenmoUsername(''))
    assert.equal(username('a'), null)
  } finally {
    sqlite.close()
  }
})
