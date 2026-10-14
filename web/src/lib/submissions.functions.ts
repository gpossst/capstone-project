import { createMiddleware, createServerFn } from '@tanstack/react-start'
import {
  getRequestHeader,
  setResponseStatus,
} from '@tanstack/react-start/server'
import { env } from 'cloudflare:workers'
import { and, desc, eq, lte } from 'drizzle-orm'
import { getDb } from '#/db'
import { locations, submissions } from '#/db/schema'
import { requireSession } from './auth.functions'
import { reserveUploadAttempt } from './upload-rate-limit'
import {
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
      contentLength > MAX_PHOTO_BYTES + 64 * 1024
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
    const bytes = new Uint8Array(await form.photo.arrayBuffer())
    if (!hasValidPhotoSignature(bytes, form.photo.type as AllowedPhotoType)) {
      throw new Error('Photo content does not match its type.')
    }

    const id = crypto.randomUUID()
    const key = `submissions/${context.uploadUserId}/${id}`
    await env.SUBMISSIONS_BUCKET.put(key, bytes, {
      httpMetadata: { contentType: form.photo.type },
      customMetadata: { ownerId: context.uploadUserId, submissionId: id },
    })
    try {
      await db.insert(submissions).values({
        id,
        userId: context.uploadUserId,
        locationId: form.locationId,
        latitude: form.latitude,
        longitude: form.longitude,
        accuracy: form.accuracy,
        photoKey: key,
        photoType: form.photo.type as AllowedPhotoType,
      })
    } catch (error) {
      await env.SUBMISSIONS_BUCKET.delete(key).catch(() => undefined)
      throw error
    }
    return { id, status: 'pending' as const }
  })

export const getMySubmissions = createServerFn({ method: 'GET' }).handler(
  async () => {
    const session = await requireSession()
    const rows = await getDb()
      .select({
        id: submissions.id,
        locationId: submissions.locationId,
        locationName: locations.name,
        status: submissions.status,
        reviewNote: submissions.reviewNote,
        createdAt: submissions.createdAt,
      })
      .from(submissions)
      .innerJoin(locations, eq(submissions.locationId, locations.id))
      .where(eq(submissions.userId, session.user.id))
      .orderBy(desc(submissions.createdAt))
    return rows.map((row) => ({
      ...row,
      photoUrl: `/api/submissions/${encodeURIComponent(row.id)}/photo`,
    }))
  },
)
