
import { createServerFn } from '@tanstack/react-start'
import { requireAdmin } from './auth.functions'

/**
 * Admin Dashboard Server Functions
 *
 * Handles protected requests for the administrator dashboard.
 * All administrative operations must verify the user's role
 * on the server, rather than trusting client-side checks.
 */

/**
 * Retrieves the identity of the currently authenticated administrator.
 *
 * A valid login session and an admin database role are required.
 * Unauthenticated requests receive HTTP 401.
 * Non-admin requests receive HTTP 403.
 */
export const getAdminDashboard = createServerFn({
  method: 'GET',
}).handler(async () => {
  const admin = await requireAdmin()

  return {
    id: admin.id,
    role: admin.role,
  }
})
