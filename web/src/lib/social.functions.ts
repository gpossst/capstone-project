import { createServerFn } from '@tanstack/react-start'
import { env } from 'cloudflare:workers'
import { getSession, requireSession } from './auth.functions'
import {
  comparePlacesSql,
  friendRankingsSql,
  profileStatsSql,
  rankFriends,
  updateFriendship,
  validateFriendAction,
  validateUserId,
  visiblePhotos,
  visitedPhotosSql,
} from './social'

type VisitedPhoto = {
  id: number
  name: string
  latitude: number
  longitude: number
  photoId: string | null
}
type Profile = { id: string; name: string; points: number; visitCount: number }
type Friendship = {
  user_id: string
  friend_id: string
  requested_by: string
  status: 'pending' | 'accepted'
}

export const getFriends = createServerFn({ method: 'GET' })
  .validator((value: unknown) => {
    if (typeof value !== 'string' || value.length > 80)
      throw new Error('Search by username using up to 80 characters.')
    return value.trim()
  })
  .handler(async ({ data }) => {
    const session = await requireSession()
    const id = session.user.id
    const [connections, people, rankings] = await Promise.all([
      env.DB.prepare(
        `SELECT f.*, u.id, u.name FROM friendships f JOIN user u
        ON u.id = CASE WHEN f.user_id = ? THEN f.friend_id ELSE f.user_id END
        WHERE f.user_id = ? OR f.friend_id = ? ORDER BY u.name`,
      )
        .bind(id, id, id)
        .all<Friendship & { id: string; name: string }>(),
      data
        ? env.DB.prepare(
            `${profileStatsSql} WHERE u.id <> ? AND instr(lower(u.name), lower(?)) > 0 ORDER BY u.name, u.id LIMIT 30`,
          )
            .bind(Date.now(), id, data)
            .all<Profile>()
        : Promise.resolve({ results: [] as Profile[] }),
      env.DB.prepare(friendRankingsSql)
        .bind(Date.now(), id, id, id, id)
        .all<Profile>(),
    ])
    return {
      userId: id,
      connections: connections.results,
      people: people.results,
      rankings: rankFriends(rankings.results),
    }
  })

export const changeFriendship = createServerFn({ method: 'POST' })
  .validator(validateFriendAction)
  .handler(async ({ data }) => {
    const session = await requireSession()
    return updateFriendship(env.DB, session.user.id, data)
  })

export const getSocialProfile = createServerFn({ method: 'GET' })
  .validator(validateUserId)
  .handler(async ({ data }) => {
    const session = await getSession()
    const viewerId = session?.user.id ?? null
    const profile = await env.DB.prepare(`${profileStatsSql} WHERE u.id = ?`)
      .bind(Date.now(), data)
      .first<Profile>()
    if (!profile) return null
    const [places, photos] = await Promise.all([
      env.DB.prepare(comparePlacesSql)
        .bind(Date.now(), data, viewerId, data, viewerId)
        .all<{ id: number; name: string; theirs: number; yours: number }>(),
      env.DB.prepare(visitedPhotosSql)
        .bind(data, Date.now())
        .all<VisitedPhoto>(),
    ])
    const friendship =
      viewerId && viewerId !== data
        ? await env.DB.prepare(
            'SELECT * FROM friendships WHERE user_id = ? AND friend_id = ?',
          )
            .bind(...[viewerId, data].sort())
            .first<Friendship>()
        : null
    return {
      ...profile,
      viewerId,
      places: places.results,
      photos: visiblePhotos(
        photos.results,
        viewerId === data || friendship?.status === 'accepted',
      ),
      friendship,
    }
  })

export const getMyVisitedPhotos = createServerFn({ method: 'GET' }).handler(
  async () => {
    const session = await requireSession()
    const { results } = await env.DB.prepare(visitedPhotosSql)
      .bind(session.user.id, Date.now())
      .all<VisitedPhoto>()
    return results
  },
)
