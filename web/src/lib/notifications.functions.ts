import { createServerFn } from '@tanstack/react-start'
import { env } from 'cloudflare:workers'
import { requireSession } from './auth.functions'
import { submissionNotificationsSql } from './notifications'
import type { SubmissionNotification } from './notifications'

export const getMyNotifications = createServerFn({ method: 'GET' }).handler(
  async () => {
    const session = await requireSession()
    const notifications = await env.DB.prepare(submissionNotificationsSql)
      .bind(session.user.id)
      .all<SubmissionNotification>()
    return notifications.results
  },
)
