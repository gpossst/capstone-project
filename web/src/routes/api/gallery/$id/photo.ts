import { createFileRoute } from '@tanstack/react-router'
import { env } from 'cloudflare:workers'
import { and, eq, lte } from 'drizzle-orm'
import { getDb } from '#/db'
import { locations, submissions } from '#/db/schema'

export const Route = createFileRoute('/api/gallery/$id/photo')({
  server: {
    handlers: {
      GET: async ({ params }) => {
        const submission = await getDb()
          .select({
            photoKey: submissions.photoKey,
            photoType: submissions.photoType,
          })
          .from(submissions)
          .innerJoin(locations, eq(submissions.locationId, locations.id))
          .where(
            and(
              eq(submissions.id, params.id),
              eq(submissions.status, 'accepted'),
              lte(locations.releaseDate, new Date()),
            ),
          )
          .get()
        if (!submission) return new Response('Not found', { status: 404 })
        const object = await env.SUBMISSIONS_BUCKET.get(submission.photoKey)
        if (!object) return new Response('Not found', { status: 404 })
        return new Response(object.body, {
          headers: {
            'Content-Type': submission.photoType,
            'Content-Length': String(object.size),
            // Recheck approval on every request, including after review changes.
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
          },
        })
      },
    },
  },
})
