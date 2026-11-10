
/**
 * VT Bounty Administrator Permissions
 *
 * Restrict Better Auth's built-in administration endpoints.
 *
 * Our application uses separate server functions for user
 * listing and role changes, with additional safety checks.
 *
 * The Better Auth Admin plugin remains responsible for
 * banning, unbanning, and revoking banned-user sessions.
 */

import { createAccessControl } from 'better-auth/plugins/access'
import { defaultStatements } from 'better-auth/plugins/admin/access'

// Define the permissions supported by Better Auth.
export const adminAccessControl = createAccessControl(defaultStatements)

/**
 * Regular users cannot perform administrative operations.
 */
export const regularUserRole = adminAccessControl.newRole({
  user: [],
  session: [],
})

/**
 * Allow account bans through Better Auth, but disable its
 * direct account deletion, impersonation, and role-changing
 * endpoints.
 *
 * Those operations must use our protected application
 * functions instead.
 */
export const administratorRole = adminAccessControl.newRole({
  user: ['ban'],
  session: [],
})
