import { createFileRoute } from '@tanstack/react-router'
import { env } from 'cloudflare:workers'
import { eq } from 'drizzle-orm'
import { getDb } from '#/db'
import { submissions, user } from '#/db/schema'
import { getAuth } from '#/lib/auth'
import { isAllowedPhotoType } from '#/lib/submissions'

export const Route = createFileRoute('/api/submissions/$id/photo')({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const session = await getAuth().api.getSession({
          headers: request.headers,
        })
        if (!session) return new Response('Unauthorized', { status: 401 })
        const submission = await getDb()
          .select({
            userId: submissions.userId,
            photoKey: submissions.photoKey,
            photoType: submissions.photoType,
            photoCount: submissions.photoCount,
          })
          .from(submissions)
          .where(eq(submissions.id, params.id))
          .get()
        const account = await getDb()
          .select({ role: user.role })
          .from(user)
          .where(eq(user.id, session.user.id))
          .get()
        if (
          !submission ||
          (submission.userId !== session.user.id && account?.role !== 'admin')
        ) {
          return new Response('Not found', { status: 404 })
        }
        // ?n=1.. selects an extra photo; the cover is n=0.
        const n = Number(new URL(request.url).searchParams.get('n') ?? 0)
        if (!Number.isInteger(n) || n < 0 || n >= submission.photoCount) {
          return new Response('Not found', { status: 404 })
        }
        const object = await env.SUBMISSIONS_BUCKET.get(
          n === 0 ? submission.photoKey : `${submission.photoKey}/${n}`,
        )
        const contentType =
          n === 0 ? submission.photoType : object?.httpMetadata?.contentType
        if (!object || !contentType || !isAllowedPhotoType(contentType)) {
          return new Response('Not found', { status: 404 })
        }
        return new Response(object.body, {
          headers: {
            'Content-Type': contentType,
            'Content-Length': String(object.size),
            'Cache-Control': 'private, no-store',
            'X-Content-Type-Options': 'nosniff',
          },
        })
      },
    },
  },
})
