import { createServerFn } from '@tanstack/react-start'
import { env } from 'cloudflare:workers'
import { LEADERBOARD_SQL, PUBLIC_USERS_SQL } from './trips'

type PublicUser = { id: string; name: string; points: number }

export const getLeaderboard = createServerFn({ method: 'GET' }).handler(
  async () => {
    const { results } = await env.DB.prepare(LEADERBOARD_SQL).all<PublicUser>()
    return results
  },
)

export const getPublicProfile = createServerFn({ method: 'GET' })
  .validator((id: unknown) => {
    if (typeof id !== 'string' || !id || id.length > 128) {
      throw new Error('Invalid user ID.')
    }
    return id
  })
  .handler(async ({ data }) => {
    return env.DB.prepare(`${PUBLIC_USERS_SQL} WHERE u.id = ?1`)
      .bind(data)
      .first<PublicUser>()
  })
