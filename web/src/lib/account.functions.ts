import { createServerFn } from '@tanstack/react-start'
import { env } from 'cloudflare:workers'
import { requireSession } from './auth.functions'
import {
  updateUsername,
  updateVenmoUsername,
  validateUsername,
  validateVenmoUsername,
} from './account'

export const getMyVenmoUsername = createServerFn({ method: 'GET' }).handler(
  async () => {
    const session = await requireSession()
    const profile = await env.DB.prepare(
      'SELECT venmo_username FROM user WHERE id = ?',
    )
      .bind(session.user.id)
      .first<{ venmo_username: string | null }>()
    return profile?.venmo_username ?? null
  },
)

export const saveMyVenmoUsername = createServerFn({ method: 'POST' })
  .validator(validateVenmoUsername)
  .handler(async ({ data }) => {
    const session = await requireSession()
    await updateVenmoUsername(env.DB, session.user.id, data)
  })

export const saveMyUsername = createServerFn({ method: 'POST' })
  .validator(validateUsername)
  .handler(async ({ data }) => {
    const session = await requireSession()
    await updateUsername(env.DB, session.user.id, data)
  })
