import { createServerFn } from '@tanstack/react-start'
import { env } from 'cloudflare:workers'
import { getSession } from './auth.functions'
import { loadLeaderboard } from './leaderboard'

export const getLeaderboard = createServerFn({ method: 'GET' }).handler(
  async () => {
    const session = await getSession()
    return loadLeaderboard(env.DB, session?.user.id ?? null)
  },
)
