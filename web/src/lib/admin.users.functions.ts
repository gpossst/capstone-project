
/**
 * Admin User Management Server Functions
 *
 * Provides administrator-only access to registered user
 * information. All operations are protected by requireAdmin().
 *
 * User account data must never be exposed through public
 * server functions without proper authorization.
 */

import { createServerFn } from '@tanstack/react-start'
import { asc, eq } from 'drizzle-orm'

import { getDb } from '#/db'
import { user } from '#/db/schema'
import { requireAdmin } from '#/lib/auth.functions'

import { getRequestHeaders } from '@tanstack/react-start/server'
import { getAuth } from '#/lib/auth'
import { env } from 'cloudflare:workers'

/**
 * Retrieve registered users for the administration page.
 *
 * Returns non-sensitive account information only.
 * Password hashes, authentication tokens, and session
 * records are intentionally excluded.
 */
export const getAdminUsers = createServerFn({
    method: 'GET',
}).handler(async () => {
    // Verify administrator permissions before accessing user records.
    await requireAdmin()

    const db = getDb()

    const users = await db
        .select({
            id: user.id,
            name: user.name,
            email: user.email,
            role: user.role,
            banned: user.banned,
            banReason: user.banReason,
            banExpires: user.banExpires,
            emailVerified: user.emailVerified,
            createdAt: user.createdAt,
        })
        .from(user)
        .orderBy(asc(user.name))

    return users.map((account) => ({
        ...account,
        createdAt: account.createdAt.toISOString(),
        banExpires: account.banExpires?.toISOString() ?? null,
    }))
})


/**
 * Change a registered user's role.
 *
 * Only administrators can call this function.
 * Administrators cannot demote themselves, preventing
 * accidental loss of their own administrative access.
 *
 * The role is validated on the server rather than
 * trusting the value submitted by the browser.
 */
export const updateAdminUserRole = createServerFn({
    method: 'POST',
})

    .validator(
        (value: unknown): { userId: string; role: 'admin' | 'user' } => {
            // Ensure the request contains an object.
            if (!value || typeof value !== 'object') {
                throw new Error('Invalid role update request.')
            }

            const data = value as Record<string, unknown>
            const userId = data.userId
            const role = data.role

            // Validate the target account.
            if (typeof userId !== 'string' || !userId.trim()) {
                throw new Error('Invalid user ID.')
            }

            // Only permit roles supported by our database schema.
            if (role !== 'admin' && role !== 'user') {
                throw new Error('Invalid user role.')
            }

            return { userId, role }
        },
    )

    .handler(async ({ data }) => {
        // Verify current administrator permissions.
        const administrator = await requireAdmin()

        // Prevent administrators from removing their own privileges.
        if (administrator.id === data.userId && data.role === 'user') {
            throw new Error('You cannot remove your own administrator role.')
        }


        const db = getDb()

        // Update the account and return its resulting role.
        const [updated] = await db
            .update(user)
            .set({ role: data.role })
            .where(eq(user.id, data.userId))
            .returning({
                id: user.id,
                role: user.role,
            })

        // Preserve the runtime check when the target user does not exist.
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
        if (!updated) {
            throw new Error('User account not found.')
        }

        return updated
    })

/**
 * Validate account-management requests at runtime.
 *
 * Never trust user IDs or ban reasons supplied by the browser.
 */
function validateAccountBan(value: unknown): {
  userId: string
  reason: string
} {
  if (!value || typeof value !== 'object') {
    throw new Error('Invalid ban request.')
  }

  const data = value as Record<string, unknown>

  if (typeof data.userId !== 'string' || !data.userId.trim()) {
    throw new Error('Invalid user ID.')
  }

  if (typeof data.reason !== 'string') {
    throw new Error('A ban reason is required.')
  }

  const reason = data.reason.trim()

  if (!reason || reason.length > 500) {
    throw new Error('Enter a ban reason between 1 and 500 characters.')
  }

  return {
    userId: data.userId.trim(),
    reason,
  }
}

/**
 * Validate a request containing a target user ID.
 */
function validateAccountId(value: unknown): { userId: string } {
  if (!value || typeof value !== 'object') {
    throw new Error('Invalid account request.')
  }

  const data = value as Record<string, unknown>

  if (
    typeof data.userId !== 'string' ||
    !data.userId.trim() ||
    data.userId.length > 200
  ) {
    throw new Error('Invalid user ID.')
  }

  return { userId: data.userId.trim() }
}

/**
 * Ban a registered user through Better Auth.
 *
 * Better Auth is responsible for recording the ban and
 * revoking existing sessions.
 *
 * Our application additionally prevents banning the
 * current administrator or another administrator.
 */
export const banAdminUser = createServerFn({
  method: 'POST',
})
  .validator(validateAccountBan)
  .handler(async ({ data }) => {
    const administrator = await requireAdmin()

    if (administrator.id === data.userId) {
      throw new Error('You cannot ban your own account.')
    }

    const db = getDb()

    const [target] = await db
      .select({
        id: user.id,
        role: user.role,
        banned: user.banned,
      })
      .from(user)
      .where(eq(user.id, data.userId))
      .limit(1)
    // Keep the runtime check for nonexistent accounts.
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
    if (!target) {
      throw new Error('User account not found.')
    }

    if (target.role === 'admin') {
      throw new Error(
        'Administrator accounts cannot be banned through this page.',
      )
    }

    if (target.banned) {
      throw new Error('This account is already banned.')
    }

    // Use Better Auth so active sessions are revoked.
    await getAuth().api.banUser({
      body: {
        userId: data.userId,
        banReason: data.reason,
      },
      headers: getRequestHeaders(),
    })

    return { userId: data.userId, banned: true }
  })

/**
 * Remove an account ban through Better Auth.
 *
 * Unbanning restores sign-in eligibility but does not
 * recreate sessions revoked during the original ban.
 */
export const unbanAdminUser = createServerFn({
  method: 'POST',
})
  .validator(validateAccountId)
  .handler(async ({ data }) => {
    const administrator = await requireAdmin()

    if (administrator.id === data.userId) {
      throw new Error('You cannot modify your own ban status.')
    }

    const [target] = await getDb()
      .select({
        id: user.id,
        banned: user.banned,
      })
      .from(user)
      .where(eq(user.id, data.userId))
      .limit(1)
    // Keep the runtime check for nonexistent accounts.
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
    if (!target) {
      throw new Error('User account not found.')
    }

    if (!target.banned) {
      throw new Error('This account is not banned.')
    }

    await getAuth().api.unbanUser({
      body: {
        userId: data.userId,
      },
      headers: getRequestHeaders(),
    })

    return { userId: data.userId, banned: false }
  })

/**
 * Validate a permanent account deletion request.
 *
 * An administrator must supply both the target account ID
 * and its exact email address as an additional confirmation.
 */
function validateAccountDeletion(value: unknown): {
  userId: string
  confirmEmail: string
} {
  if (!value || typeof value !== 'object') {
    throw new Error('Invalid account deletion request.')
  }

  const data = value as Record<string, unknown>

  if (
    typeof data.userId !== 'string' ||
    !data.userId.trim() ||
    data.userId.length > 200
  ) {
    throw new Error('Invalid user ID.')
  }

  if (
    typeof data.confirmEmail !== 'string' ||
    !data.confirmEmail.trim() ||
    data.confirmEmail.length > 320
  ) {
    throw new Error('Enter the account email to confirm deletion.')
  }

  return {
    userId: data.userId.trim(),
    confirmEmail: data.confirmEmail.trim(),
  }
}

/**
 * Permanently delete an inactive regular user account.
 *
 * Safety rules:
 * - Requires administrator authorization.
 * - Prevents self-deletion.
 * - Prevents deletion of any administrator.
 * - Requires exact email confirmation.
 * - Refuses deletion if the account has gameplay or social history.
 *
 * A single conditional DELETE checks these rules at the same
 * time as deleting the account, avoiding a check/delete race.
 *
 * SQLite foreign keys cascade to the account's authentication
 * sessions, linked login accounts, and other dependent rows.
 *
 * Users with photo submissions are not eligible, so this operation
 * does not leave behind submission photos in R2.
 */
export const deleteAdminUser = createServerFn({
  method: 'POST',
})
  .validator(validateAccountDeletion)
  .handler(async ({ data }) => {
    // Check the administrator's current database role.
    const administrator = await requireAdmin()

    if (administrator.id === data.userId) {
      throw new Error('You cannot delete your own account.')
    }

    // Perform an atomic, restricted deletion.
    // Any existing protected activity prevents the DELETE.
    const result = await env.DB
      .prepare(
        `
        DELETE FROM user
        WHERE id = ?
          AND email = ?
          AND role = 'user'
          AND id <> ?

          AND NOT EXISTS (
            SELECT 1 FROM submissions
            WHERE user_id = user.id
          )

          AND NOT EXISTS (
            SELECT 1 FROM trips
            WHERE user_id = user.id
          )

          AND NOT EXISTS (
            SELECT 1 FROM point_awards
            WHERE user_id = user.id
          )

          AND NOT EXISTS (
            SELECT 1 FROM weekly_rewards
            WHERE user_id = user.id
          )

          AND NOT EXISTS (
            SELECT 1 FROM friendships
            WHERE user_id = user.id
               OR friend_id = user.id
               OR requested_by = user.id
          )

          AND NOT EXISTS (
            SELECT 1 FROM route_sessions
            WHERE user_id = user.id
          )

          AND NOT EXISTS (
            SELECT 1 FROM upload_rate_limits
            WHERE user_id = user.id
          )
        `,
      )
      .bind(data.userId, data.confirmEmail, administrator.id)
      .run()

    // D1 also counts cascaded auth records when deleting an account.
    if (result.meta.changes === 0) {
      throw new Error(
        'Account deletion was blocked. Verify the email and ' +
          'confirm the account is a regular user with no ' +
          'submissions, trips, points, rewards, or social history.',
      )
    }

    return {
      userId: data.userId,
      deleted: true,
    }
  })