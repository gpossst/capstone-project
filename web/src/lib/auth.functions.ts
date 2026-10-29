import { createServerFn, createServerOnlyFn } from '@tanstack/react-start'
import {
  getRequestHeaders,
  setResponseStatus,
} from '@tanstack/react-start/server'
import { getAuth } from './auth'

import { eq } from 'drizzle-orm'
import { getDb } from '#/db'
import { user } from '#/db/schema'

export const getSession = createServerFn({ method: 'GET' }).handler(
  async () => {
    return getAuth().api.getSession({ headers: getRequestHeaders() })
  },
)

// Call this inside every server function that reads or writes private data.
export const requireSession = createServerOnlyFn(async () => {
  const session = await getAuth().api.getSession({
    headers: getRequestHeaders(),
  })
  if (!session) {
    setResponseStatus(401)
    throw new Error('Sign in to continue.')
  }
  return session
})

/**
 * Verifies that the current request belongs to an administrator.
 *
 * First validates the user's session, then checks the user's role
 * directly in the database.
 *
 * Throws HTTP 401 for unauthenticated requests (via requireSession)
 * and HTTP 403 for authenticated users without admin privileges.
 *
 * Every server function that handles administrative data must call
 * this helper before accessing or modifying protected resources.
 */
export const requireAdmin = createServerOnlyFn(async () => {
  // Ensure the request has a valid authenticated session.
  const session = await requireSession()

  // Retrieve the user's current role from the database.
  const [currentUser] = await getDb()
    .select({
      id: user.id,
      role: user.role,
    })
    .from(user)
    .where(eq(user.id, session.user.id))
    .limit(1)

  // Validate both user existence and current administrator privileges.
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
  if (!currentUser || currentUser.role !== 'admin') {
    setResponseStatus(403)
    throw new Error('Administrator access required.')
  }

  // Return the authenticated administrator's identity.
  return currentUser
})