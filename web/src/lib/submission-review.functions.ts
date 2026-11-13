import { createMiddleware, createServerFn } from '@tanstack/react-start'
import { and, asc, desc, eq, sql } from 'drizzle-orm'
import { getDb } from '#/db'
import {
  locations,
  pointAwards,
  submissions,
  tripLocations,
  user,
} from '#/db/schema'
import { requireAdmin, requireSession } from './auth.functions'
import { validateReview } from './admin'

export const getAdminAccess = createServerFn({ method: 'GET' }).handler(
  async () => {
    const session = await requireSession()
    const account = await getDb()
      .select({ role: user.role })
      .from(user)
      .where(eq(user.id, session.user.id))
      .get()
    return account?.role === 'admin'
  },
)

const adminMiddleware = createMiddleware({ type: 'function' }).server(
  async ({ next }) => {
    await requireAdmin()
    return next()
  },
)

export const getAdminData = createServerFn({ method: 'GET' })
  .middleware([adminMiddleware])
  .handler(async () => {
    const db = getDb()
    const [allLocations, allSubmissions] = await Promise.all([
      db
        .select({ id: locations.id, name: locations.name })
        .from(locations)
        .orderBy(asc(locations.name)),
      db
        .select({
          id: submissions.id,
          locationId: submissions.locationId,
          locationName: locations.name,
          userName: user.name,
          userEmail: user.email,
          venmoUsername: user.venmoUsername,
          compensation: locations.compensation,
          moneyWinnerId: sql<
            string | null
          >`(SELECT winner.id FROM submissions winner
            WHERE winner.location_id = locations.id AND winner.status = 'accepted'
            ORDER BY winner.updated_at, winner.id LIMIT 1)`,
          status: submissions.status,
          reviewNote: submissions.reviewNote,
          createdAt: submissions.createdAt,
          latitude: submissions.latitude,
          longitude: submissions.longitude,
          accuracy: submissions.accuracy,
          photoCount: submissions.photoCount,
          points: sql<number>`CASE WHEN ${submissions.tripId} IS NOT NULL
            THEN coalesce(${tripLocations.points}, 0)
            ELSE cast(${submissions.routeDistanceMeters} / 16.09344 as integer) END`,
          awardedPoints: pointAwards.points,
        })
        .from(submissions)
        .innerJoin(locations, eq(submissions.locationId, locations.id))
        .innerJoin(user, eq(submissions.userId, user.id))
        .leftJoin(
          tripLocations,
          and(
            eq(submissions.tripId, tripLocations.tripId),
            eq(submissions.locationId, tripLocations.locationId),
          ),
        )
        .leftJoin(
          pointAwards,
          and(
            eq(pointAwards.userId, submissions.userId),
            eq(pointAwards.locationId, submissions.locationId),
          ),
        )
        .orderBy(desc(submissions.createdAt)),
    ])
    return { locations: allLocations, submissions: allSubmissions }
  })

export const reviewSubmission = createServerFn({ method: 'POST' })
  .middleware([adminMiddleware])
  .validator(validateReview)
  .handler(async ({ data }) => {
    const updated = await getDb()
      .update(submissions)
      .set({ status: data.status, reviewNote: data.reviewNote || null })
      .where(
        and(eq(submissions.id, data.id), eq(submissions.status, 'pending')),
      )
      .returning({ id: submissions.id })
      .all()
    if (updated.length === 0)
      throw new Error(
        'This submission was already reviewed or no longer exists. Refresh the dashboard.',
      )
    return updated[0]
  })
