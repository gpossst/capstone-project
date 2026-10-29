import { createServerFn } from '@tanstack/react-start'
import { and, eq, isNull, lte } from 'drizzle-orm'
import { getDb } from '#/db'
import { locations, routeSessions } from '#/db/schema'
import { requireSession } from './auth.functions'
import {
  MAX_ROUTE_DURATION_MS,
  validateLocationId,
  routeDistance,
  validateRouteTrace,
} from './routing'

export const startRoute = createServerFn({ method: 'POST' })
  .validator(validateLocationId)
  .handler(async ({ data }) => {
    const session = await requireSession()
    const db = getDb()
    const location = await db
      .select({ id: locations.id })
      .from(locations)
      .where(
        and(eq(locations.id, data), lte(locations.releaseDate, new Date())),
      )
      .get()
    if (!location) throw new Error('Location is unavailable.')
    const route = {
      id: crypto.randomUUID(),
      userId: session.user.id,
      locationId: data,
      startedAt: new Date(),
    }
    await db.insert(routeSessions).values(route)
    return { id: route.id, startedAt: route.startedAt.getTime() }
  })

export const stopRoute = createServerFn({ method: 'POST' })
  .validator(validateRouteTrace)
  .handler(async ({ data }) => {
    const session = await requireSession()
    const db = getDb()
    const route = await db
      .select()
      .from(routeSessions)
      .where(
        and(
          eq(routeSessions.id, data.id),
          eq(routeSessions.userId, session.user.id),
        ),
      )
      .get()
    if (!route) throw new Error('Route is unavailable.')
    // Retrying Stop after a lost response returns the original result.
    if (route.stoppedAt) return { distanceMeters: route.distanceMeters }
    const now = Date.now()
    if (
      now - route.startedAt.getTime() > MAX_ROUTE_DURATION_MS ||
      data.fixes.some(
        (fix) =>
          fix.timestamp < route.startedAt.getTime() || fix.timestamp > now,
      )
    ) {
      throw new Error(
        'Route samples must fall within a route of at most 12 hours.',
      )
    }
    await db
      .update(routeSessions)
      .set({
        stoppedAt: new Date(now),
        distanceMeters: routeDistance(data.fixes),
      })
      .where(
        and(eq(routeSessions.id, route.id), isNull(routeSessions.stoppedAt)),
      )
    const saved = await db
      .select({ distanceMeters: routeSessions.distanceMeters })
      .from(routeSessions)
      .where(eq(routeSessions.id, route.id))
      .get()
    return saved!
  })
