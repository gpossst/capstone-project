import { createServerFn } from '@tanstack/react-start'
import { env } from 'cloudflare:workers'
import { requireSession } from './auth.functions'
import { pointsTotalSql } from './leaderboard'
import {
  getTripReward,
  recordPosition,
  validateTripPosition,
  validateTripUpdate,
} from './trips'

export const getActiveTrip = createServerFn({ method: 'GET' }).handler(
  async () => {
    const session = await requireSession()
    return env.DB.prepare(
      'SELECT id, distance_meters FROM trips WHERE user_id = ? AND ended_at IS NULL',
    )
      .bind(session.user.id)
      .first<{ id: string; distance_meters: number }>()
  },
)

export const startTrip = createServerFn({ method: 'POST' })
  .validator(validateTripPosition)
  .handler(async ({ data }) => {
    const session = await requireSession()
    await env.DB.prepare(
      `INSERT INTO trips (id, user_id, latitude, longitude, created_at)
      VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
    )
      .bind(
        crypto.randomUUID(),
        session.user.id,
        data.latitude,
        data.longitude,
        Date.now(),
      )
      .run()
    return env.DB.prepare(
      'SELECT id, distance_meters FROM trips WHERE user_id = ? AND ended_at IS NULL',
    )
      .bind(session.user.id)
      .first<{ id: string; distance_meters: number }>()
  })

export const recordTripPosition = createServerFn({ method: 'POST' })
  .validator(validateTripUpdate)
  .handler(async ({ data }) => {
    const session = await requireSession()
    return recordPosition(env.DB, session.user.id, data, data.tripId)
  })

export const endTrip = createServerFn({ method: 'POST' }).handler(async () => {
  const session = await requireSession()
  await env.DB.prepare(
    'UPDATE trips SET ended_at = ? WHERE user_id = ? AND ended_at IS NULL',
  )
    .bind(Date.now(), session.user.id)
    .run()
})

export const getMyPoints = createServerFn({ method: 'GET' }).handler(
  async () => {
    const session = await requireSession()
    const row = await env.DB.prepare(pointsTotalSql)
      .bind(session.user.id)
      .first<{ points: number }>()
    return row?.points ?? 0
  },
)

export const getSubmissionReward = createServerFn({ method: 'GET' })
  .validator((value: unknown) => {
    const data = value as { tripId?: unknown; locationId?: unknown } | null
    if (
      !data ||
      typeof data.tripId !== 'string' ||
      !/^[a-f0-9-]{36}$/.test(data.tripId) ||
      typeof data.locationId !== 'number' ||
      !Number.isSafeInteger(data.locationId) ||
      data.locationId <= 0
    ) {
      throw new Error('Invalid trip or location.')
    }
    return { tripId: data.tripId, locationId: data.locationId }
  })
  .handler(async ({ data }) => {
    const session = await requireSession()
    return getTripReward(env.DB, session.user.id, data.tripId, data.locationId)
  })
