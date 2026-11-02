import { createFileRoute } from '@tanstack/react-router'
import { env } from 'cloudflare:workers'
import { eq } from 'drizzle-orm'
import { getDb } from '#/db'
import { submissions, user } from '#/db/schema'
import { getAuth } from '#/lib/auth'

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
        const object = await env.SUBMISSIONS_BUCKET.get(submission.photoKey)
        if (!object) return new Response('Not found', { status: 404 })
        return new Response(object.body, {
          headers: {
            'Content-Type': submission.photoType,
            'Content-Length': String(object.size),
            'Cache-Control': 'private, no-store',
            'X-Content-Type-Options': 'nosniff',
          },
        })
      },
    },
  },
})
