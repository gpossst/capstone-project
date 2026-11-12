import { createMiddleware, createServerFn } from '@tanstack/react-start'
import {
  getRequestHeader,
  setResponseStatus,
} from '@tanstack/react-start/server'
import { env } from 'cloudflare:workers'
import { and, desc, eq, isNull, lte, sql } from 'drizzle-orm'
import { getDb } from '#/db'
import {
  locations,
  pointAwards,
  routeSessions,
  submissions,
  tripLocations,
  trips,
} from '#/db/schema'
import { requireSession } from './auth.functions'
import {
  recordPosition,
  getTripReward,
  validateTripPosition,
  voidFastTrip,
} from './trips'
import { reserveUploadAttempt } from './upload-rate-limit'
import {
  MAX_PHOTOS,
  MAX_PHOTO_BYTES,
  SUBMISSION_RADIUS_METERS,
  distanceMeters,
  hasValidPhotoSignature,
  validateUpload,
} from './submissions'
import type { AllowedPhotoType } from './submissions'

const uploadMiddleware = createMiddleware({ type: 'function' }).server(
  async ({ next }) => {
    const session = await requireSession()
    const retryAfter = await reserveUploadAttempt(env.DB, session.user.id)
    if (retryAfter > 0) {
      setResponseStatus(429)
      throw new Error(
        `Upload limit reached. Try again in ${Math.ceil(retryAfter / 60)} minute(s).`,
      )
    }
    return next({ context: { uploadUserId: session.user.id } })
  },
)

export const submitPhoto = createServerFn({ method: 'POST' })
  .middleware([uploadMiddleware])
  .validator(validateUpload)
  .handler(async ({ data, context }) => {
    const form = data
    const contentLength = Number(getRequestHeader('content-length'))
    if (
      Number.isFinite(contentLength) &&
      contentLength > MAX_PHOTOS * MAX_PHOTO_BYTES + 64 * 1024
    ) {
      throw new Error('Upload is too large.')
    }
    const db = getDb()
    const location = await db
      .select({
        id: locations.id,
        latitude: locations.latitude,
        longitude: locations.longitude,
      })
      .from(locations)
      .where(
        and(
          eq(locations.id, form.locationId),
          lte(locations.releaseDate, new Date()),
        ),
      )
      .get()
    if (!location) throw new Error('Location is unavailable.')
    if (
      distanceMeters(
        form.latitude,
        form.longitude,
        location.latitude,
        location.longitude,
      ) > SUBMISSION_RADIUS_METERS
    ) {
      throw new Error('Move within 100 feet of this marker and try again.')
    }
    let routeDistanceMeters = 0
    if (form.routeId) {
      const route = await db
        .select()
        .from(routeSessions)
        .where(
          and(
            eq(routeSessions.id, form.routeId),
            eq(routeSessions.userId, context.uploadUserId),
            eq(routeSessions.locationId, form.locationId),
          ),
        )
        .get()
      if (!route?.stoppedAt)
        throw new Error('Stop routing to this location before uploading.')
      routeDistanceMeters = route.distanceMeters
    }
    const photos = await Promise.all(
      form.photos.map(async (photo) => {
        const bytes = new Uint8Array(await photo.arrayBuffer())
        const type = photo.type as AllowedPhotoType
        if (!hasValidPhotoSignature(bytes, type)) {
          throw new Error('Photo content does not match its type.')
        }
        return { bytes, type }
      }),
    )

    if (form.tripId) {
      await recordPosition(
        env.DB,
        context.uploadUserId,
        validateTripPosition(form),
        form.tripId,
      )
    }

    const id = crypto.randomUUID()
    const key = `submissions/${context.uploadUserId}/${id}`
    const keys = photos.map((_, n) => (n === 0 ? key : `${key}/${n}`))
    const deletePhotos = () =>
      env.SUBMISSIONS_BUCKET.delete(keys).catch(() => undefined)
    try {
      await Promise.all(
        photos.map(({ bytes, type }, n) =>
          env.SUBMISSIONS_BUCKET.put(keys[n], bytes, {
            httpMetadata: { contentType: type },
            customMetadata: { ownerId: context.uploadUserId, submissionId: id },
          }),
        ),
      )
    } catch (error) {
      await deletePhotos()
      throw error
    }
    try {
      const insert = db.insert(submissions).values({
        tripId: form.tripId,
        id,
        userId: context.uploadUserId,
        locationId: form.locationId,
        latitude: form.latitude,
        longitude: form.longitude,
        accuracy: form.accuracy,
        routeDistanceMeters,
        photoKey: key,
        photoType: photos[0].type,
        photoCount: photos.length,
      })
      if (form.tripId) {
        await db.batch([
          insert,
          db
            .update(trips)
            .set({ endedAt: new Date() })
            .where(
              and(
                eq(trips.id, form.tripId),
                eq(trips.userId, context.uploadUserId),
                isNull(trips.endedAt),
              ),
            ),
        ])
      } else {
        await insert
      }
    } catch (error) {
      await deletePhotos()
      throw error
    }
    const tooFast = form.tripId
      ? await voidFastTrip(env.DB, form.tripId, form.locationId)
      : false
    const reward = form.tripId
      ? await getTripReward(
          env.DB,
          context.uploadUserId,
          form.tripId,
          form.locationId,
        )
      : {
          points: Math.floor(routeDistanceMeters / 16.09344),
          distanceMeters: routeDistanceMeters,
          alreadyEarned: false,
        }
    const existingAward = await db
      .select({ points: pointAwards.points })
      .from(pointAwards)
      .where(
        and(
          eq(pointAwards.userId, context.uploadUserId),
          eq(pointAwards.locationId, form.locationId),
        ),
      )
      .get()
    return {
      id,
      status: 'pending' as const,
      ...reward,
      ...(existingAward ? { points: 0, alreadyEarned: true } : {}),
      tooFast,
    }
  })

export const getMySubmissions = createServerFn({ method: 'GET' }).handler(
  async () => {
    const session = await requireSession()
    const rows = await getDb()
      .select({
        id: submissions.id,
        locationId: submissions.locationId,
        tripId: submissions.tripId,
        points: sql<number>`coalesce(${tripLocations.points}, cast(${submissions.routeDistanceMeters} / 16.09344 as integer))`,
        awardedPoints: pointAwards.points,
        distanceMeters: tripLocations.distanceMeters,
        locationName: locations.name,
        status: submissions.status,
        reviewNote: submissions.reviewNote,
        createdAt: submissions.createdAt,
      })
      .from(submissions)
      .innerJoin(locations, eq(submissions.locationId, locations.id))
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
      .where(eq(submissions.userId, session.user.id))
      .orderBy(desc(submissions.createdAt))
    return rows.map((row) => ({
      ...row,
      photoUrl: `/api/submissions/${encodeURIComponent(row.id)}/photo`,
    }))
  },
)
