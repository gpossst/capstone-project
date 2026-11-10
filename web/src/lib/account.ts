// Venmo usernames are 5–30 letters, numbers, hyphens, or underscores.
export function validateVenmoUsername(value: unknown): string | null {
  if (typeof value !== 'string') {
    throw new Error('Enter a valid Venmo username.')
  }
  const username = value.trim().replace(/^@/, '')
  if (!username) return null
  if (!/^[A-Za-z0-9_-]{5,30}$/.test(username)) {
    throw new Error(
      'Enter a valid Venmo username: 5–30 letters, numbers, hyphens, or underscores.',
    )
  }
  return username
}

export async function updateVenmoUsername(
  db: D1Database,
  userId: string,
  username: string | null,
) {
  await db
    .prepare('UPDATE user SET venmo_username = ?, updated_at = ? WHERE id = ?')
    .bind(username, Date.now(), userId)
    .run()
}

// Usernames are public and replace real names: 3–30 letters, numbers,
// periods, or underscores, unique ignoring case.
export function validateUsername(value: unknown): string {
  const username = typeof value === 'string' ? value.trim() : ''
  if (!/^[A-Za-z0-9._]{3,30}$/.test(username)) {
    throw new Error(
      'Enter a valid username: 3–30 letters, numbers, periods, or underscores.',
    )
  }
  return username
}

export async function isUsernameTaken(db: D1Database, username: string) {
  return !!(await db
    .prepare('SELECT 1 FROM user WHERE lower(name) = lower(?)')
    .bind(username)
    .first())
}

// Single statement so the uniqueness check and the write can't interleave.
export async function updateUsername(
  db: D1Database,
  userId: string,
  username: string,
) {
  const result = await db
    .prepare(
      `UPDATE user SET name = ?1, updated_at = ?2 WHERE id = ?3
      AND NOT EXISTS (SELECT 1 FROM user WHERE lower(name) = lower(?1) AND id <> ?3)`,
    )
    .bind(username, Date.now(), userId)
    .run()
  if (!result.meta.changes) throw new Error('That username is taken.')
}
