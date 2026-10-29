import { createServerFn } from '@tanstack/react-start'
import { env } from 'cloudflare:workers'
import { requireSession } from './auth.functions'
import { updateVenmoEmail, validateVenmoEmail } from './account'

export const getMyVenmoEmail = createServerFn({ method: 'GET' }).handler(
  async () => {
    const session = await requireSession()
    const profile = await env.DB.prepare(
      'SELECT venmo_email FROM user WHERE id = ?',
    )
      .bind(session.user.id)
      .first<{ venmo_email: string | null }>()
    return profile?.venmo_email ?? null
  },
)

export const saveMyVenmoEmail = createServerFn({ method: 'POST' })
  .validator(validateVenmoEmail)
  .handler(async ({ data }) => {
    const session = await requireSession()
    await updateVenmoEmail(env.DB, session.user.id, data)
  })
