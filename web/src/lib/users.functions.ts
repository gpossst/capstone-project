import { createServerFn } from '@tanstack/react-start'
import { env } from 'cloudflare:workers'
import { publicUsersSql } from './leaderboard'

type PublicUser = { id: string; name: string; points: number }

export const getLeaderboard = createServerFn({ method: 'GET' }).handler(
  async () => {
    const { results } = await env.DB.prepare(
      `${publicUsersSql} ORDER BY points DESC, u.id LIMIT 10`,
    ).all<PublicUser>()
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
    return env.DB.prepare(`${publicUsersSql} WHERE u.id = ?1`)
      .bind(data)
      .first<PublicUser>()
  })
