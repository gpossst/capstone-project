export function validateVenmoEmail(value: unknown): string | null {
  if (typeof value !== 'string') {
    throw new Error('Enter a valid Venmo email address.')
  }
  const email = value.trim()
  if (!email) return null
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('Enter a valid Venmo email address.')
  }
  return email
}

export async function updateVenmoEmail(
  db: D1Database,
  userId: string,
  email: string | null,
) {
  await db
    .prepare('UPDATE user SET venmo_email = ?, updated_at = ? WHERE id = ?')
    .bind(email, Date.now(), userId)
    .run()
}
