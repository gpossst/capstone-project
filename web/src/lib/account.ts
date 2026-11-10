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
