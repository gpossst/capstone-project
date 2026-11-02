import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { updateVenmoEmail, validateVenmoEmail } from '../src/lib/account.ts'

test('Venmo emails are trimmed, optional, and validated', () => {
  assert.equal(
    validateVenmoEmail(' person+venmo@example.com '),
    'person+venmo@example.com',
  )
  assert.equal(validateVenmoEmail(''), null)
  assert.equal(validateVenmoEmail('   '), null)
  for (const value of [
    null,
    {},
    123,
    'person',
    'person@',
    '@example.com',
    'a b@example.com',
    'a@b@example.com',
    `${'a'.repeat(243)}@example.com`,
  ]) {
    assert.throws(() => validateVenmoEmail(value), /valid Venmo email/)
  }
})

test('Venmo emails persist, can be changed or cleared, and only update the specified account', async () => {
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
    const email = (id) =>
      sqlite.prepare('SELECT venmo_email FROM user WHERE id = ?').get(id)
        .venmo_email
    assert.equal(email('a'), null)
    await updateVenmoEmail(db, 'a', validateVenmoEmail(' venmo@example.com '))
    assert.equal(email('a'), 'venmo@example.com')
    assert.equal(email('b'), null)
    assert.equal(
      sqlite.prepare("SELECT email FROM user WHERE id = 'a'").get().email,
      'a@example.com',
    )
    await updateVenmoEmail(db, 'a', validateVenmoEmail('other@example.com'))
    assert.equal(email('a'), 'other@example.com')
    await updateVenmoEmail(db, 'a', validateVenmoEmail(''))
    assert.equal(email('a'), null)
  } finally {
    sqlite.close()
  }
})
