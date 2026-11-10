/**
 * Admin User Management Page
 *
 * Displays registered users and provides filtering by
 * name, email address, and role.
 *
 * All user information is loaded through an administrator-
 * protected server function.
 */

import { useState } from 'react'
import {
  Link,
  createFileRoute,
  redirect,
  useRouter,
} from '@tanstack/react-router'

import { getSession } from '#/lib/auth.functions'
import {
  banAdminUser,
  getAdminUsers,
  unbanAdminUser,
  updateAdminUserRole,
  deleteAdminUser,
} from '#/lib/admin.users.functions'

export const Route = createFileRoute('/admin/users')({
  beforeLoad: async () => {
    const session = await getSession()

    if (!session) {
      throw redirect({ to: '/login' })
    }
  },

  loader: () => getAdminUsers(),

  head: () => ({
    meta: [{ title: 'User Management | Capstone' }],
  }),

  errorComponent: () => (
    <main className="auth-page">
      <section className="auth-panel">
        <h1 className="display-title">User management unavailable</h1>
        <p>
          You may not have administrator access, or user data could not be
          loaded.
        </p>
        <Link to="/admin">Return to Admin Dashboard</Link>
      </section>
    </main>
  ),

  component: AdminUsersPage,
})

/**
 * Main administration interface for the user directory.
 */
function AdminUsersPage() {
  const users = Route.useLoaderData()

  const [search, setSearch] = useState('')
  const [roleFilter, setRoleFilter] = useState('all')

  // Track role changes and display administrator feedback.
  const router = useRouter()
  const [updatingUserId, setUpdatingUserId] = useState<string | null>(null)
  const [roleMessage, setRoleMessage] = useState('')
  const [roleError, setRoleError] = useState('')

  /**
   * Ask for confirmation before changing an account's role.
   *
   * The server independently checks administrator permissions
   * and prevents self-demotion.
   */
  async function handleRoleChange(account: (typeof users)[number]) {
    const nextRole = account.role === 'admin' ? 'user' : 'admin'

    const confirmed = window.confirm(
      `Change ${account.email} from ${account.role} to ${nextRole}?`,
    )

    if (!confirmed) return

    setUpdatingUserId(account.id)
    setRoleMessage('')
    setRoleError('')

    try {
      await updateAdminUserRole({
        data: {
          userId: account.id,
          role: nextRole,
        },
      })

      // Refresh the server-loaded user directory.
      await router.invalidate({ sync: true })

      setRoleMessage(`${account.email} now has the ${nextRole} role.`)
    } catch (error) {
      setRoleError(
        error instanceof Error ? error.message : 'Unable to update user role.',
      )
    } finally {
      setUpdatingUserId(null)
    }
  }

  // Track account restrictions independently of role changes.
  const [updatingBanId, setUpdatingBanId] = useState<string | null>(null)
  const [banMessage, setBanMessage] = useState('')
  const [banError, setBanError] = useState('')

  /**
   * Confirm and submit an account ban or unban request.
   *
   * The server validates authorization and performs the
   * actual account restriction through Better Auth.
   */
  async function handleBanChange(account: (typeof users)[number]) {
    if (updatingBanId !== null) return

    // Prevent accidental restrictions on administrator accounts.
    if (account.role === 'admin') {
      setBanError('Administrator accounts cannot be banned here.')
      return
    }

    let reason = ''

    if (account.banned) {
      const confirmed = window.confirm(
        `Unban ${account.email} and allow them to sign in again?`,
      )

      if (!confirmed) return
    } else {
      const enteredReason = window.prompt(
        `Enter a reason for banning ${account.email}:`,
      )

      if (enteredReason === null) return

      reason = enteredReason.trim()

      if (!reason || reason.length > 500) {
        setBanError('Enter a ban reason between 1 and 500 characters.')
        return
      }

      const confirmed = window.confirm(
        `Ban ${account.email}?\n\nReason: ${reason}`,
      )

      if (!confirmed) return
    }

    setUpdatingBanId(account.id)
    setBanMessage('')
    setBanError('')

    try {
      if (account.banned) {
        await unbanAdminUser({
          data: { userId: account.id },
        })
      } else {
        await banAdminUser({
          data: {
            userId: account.id,
            reason,
          },
        })
      }

      await router.invalidate({ sync: true })

      setBanMessage(
        `${account.email} was ${account.banned ? 'unbanned' : 'banned'}.`,
      )
    } catch (error) {
      setBanError(
        error instanceof Error
          ? error.message
          : 'Unable to update account restriction.',
      )
    } finally {
      setUpdatingBanId(null)
    }
  }

  // Track permanent account deletion independently of role changes.
  const [deletingUserId, setDeletingUserId] = useState<string | null>(null)
  const [deleteMessage, setDeleteMessage] = useState('')
  const [deleteError, setDeleteError] = useState('')

  /**
   * Permanently delete an inactive regular user.
   *
   * Requires typing the exact email address to prevent
   * accidental deletion of the wrong account.
   */
  async function handleDeleteUser(account: (typeof users)[number]) {
    if (deletingUserId !== null) return

    // The server repeats these checks independently.
    if (account.role === 'admin') {
      setDeleteError('Administrator accounts cannot be deleted.')
      return
    }

    const confirmation = window.prompt(
      `PERMANENTLY DELETE ${account.email}?\n\n` +
        'This removes the account and its authentication data.\n' +
        'Accounts with submissions, trips, points, or social history ' +
        'cannot be deleted using this tool.\n\n' +
        'Type the exact email address to confirm:',
    )

    // Cancel or incorrectly entered email means no deletion.
    if (confirmation === null) return

    if (confirmation.trim() !== account.email) {
      setDeleteError('Email confirmation did not match.')
      return
    }

    const confirmed = window.confirm(
      `Final confirmation:\n\n` +
        `Permanently delete ${account.email}?\n\n` +
        'This action cannot be undone.',
    )

    if (!confirmed) return

    setDeletingUserId(account.id)
    setDeleteMessage('')
    setDeleteError('')

    try {
      await deleteAdminUser({
        data: {
          userId: account.id,
          confirmEmail: confirmation.trim(),
        },
      })

      // Refresh the directory after successful deletion.
      await router.invalidate({ sync: true })

      setDeleteMessage(`${account.email} was permanently deleted.`)
    } catch (error) {
      setDeleteError(
        error instanceof Error
          ? error.message
          : 'Unable to delete user account.',
      )
    } finally {
      setDeletingUserId(null)
    }
  }

  // Filter accounts by name, email address, and role.
  const filteredUsers = users.filter((account) => {
    const query = search.trim().toLowerCase()

    const matchesSearch =
      account.name.toLowerCase().includes(query) ||
      account.email.toLowerCase().includes(query)

    const matchesRole = roleFilter === 'all' || account.role === roleFilter

    return matchesSearch && matchesRole
  })

  return (
    <>
      <nav className="page-nav" aria-label="Page">
        <Link to="/admin">Back to Admin Dashboard</Link>
      </nav>

      <main className="auth-page admin-page">
        <section className="auth-panel">
          <h1 className="display-title">User Management</h1>

          <p>View registered accounts and manage user permissions.</p>

          <p>
            <strong>{users.length}</strong> registered users
          </p>
        </section>

        <section
          className="account-submissions"
          aria-labelledby="user-directory-title"
        >
          <h2 id="user-directory-title" className="display-title">
            Registered Users
          </h2>

          <div className="auth-panel admin-users-panel">
            <div className="admin-user-filters">
              <label>
                Search users
                <input
                  type="search"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Search by name or email"
                />
              </label>

              <label>
                Role
                <select
                  value={roleFilter}
                  onChange={(event) => setRoleFilter(event.target.value)}
                >
                  <option value="all">All roles</option>
                  <option value="admin">Administrators</option>
                  <option value="user">Regular users</option>
                </select>
              </label>
            </div>

            <p>
              Showing {filteredUsers.length} of {users.length} users
            </p>

            {/* Display feedback after changing a user's role. */}
            {roleMessage && <p role="status">{roleMessage}</p>}

            {roleError && (
              <p role="alert" className="admin-location-error">
                {roleError}
              </p>
            )}

            {banMessage && <p role="status">{banMessage}</p>}

            {banError && (
              <p role="alert" className="admin-location-error">
                {banError}
              </p>
            )}

            {deleteMessage && <p role="status">{deleteMessage}</p>}

            {deleteError && (
              <p role="alert" className="admin-location-error">
                {deleteError}
              </p>
            )}

            {/* Show the user directory or an empty-state message. */}
            {filteredUsers.length === 0 ? (
              <p>No users match your filters.</p>
            ) : (
              <div className="admin-user-table-wrapper">
                <table className="admin-user-table">
                  <thead>
                    <tr>
                      <th scope="col">Name</th>
                      <th scope="col">Email</th>
                      <th scope="col">Role</th>
                      <th scope="col">Status</th>
                      <th scope="col">Verified</th>
                      <th scope="col">Joined</th>
                      <th scope="col">Actions</th>
                    </tr>
                  </thead>

                  <tbody>
                    {filteredUsers.map((account) => (
                      <tr key={account.id}>
                        <td>{account.name}</td>
                        <td>{account.email}</td>
                        <td>{account.role}</td>
                        <td>
                          <span
                            className={
                              account.banned
                                ? 'admin-user-status banned'
                                : 'admin-user-status active'
                            }
                          >
                            {account.banned ? 'Banned' : 'Active'}
                          </span>

                          {account.banned && account.banReason && (
                            <div className="admin-user-ban-reason">
                              {account.banReason}
                            </div>
                          )}
                        </td>
                        <td>{account.emailVerified ? 'Yes' : 'No'}</td>
                        <td>
                          {new Date(account.createdAt).toLocaleDateString()}
                        </td>

                        <td>
                          {/* Group account management actions together. */}
                          <div className="admin-user-actions">
                            {/* Promote or demote a user's administrator permissions. */}
                            <button
                              type="button"
                              className="admin-user-role-button"
                              disabled={
                                updatingUserId !== null ||
                                updatingBanId !== null
                              }
                              onClick={() => void handleRoleChange(account)}
                            >
                              {updatingUserId === account.id
                                ? 'Updating...'
                                : account.role === 'admin'
                                  ? 'Demote to User'
                                  : 'Promote to Admin'}
                            </button>

                            {/* Ban or unban regular user accounts. */}
                            <button
                              type="button"
                              className="admin-user-ban-button"
                              disabled={
                                account.role === 'admin' ||
                                updatingBanId !== null ||
                                updatingUserId !== null
                              }
                              onClick={() => void handleBanChange(account)}
                            >
                              {updatingBanId === account.id
                                ? 'Updating...'
                                : account.banned
                                  ? 'Unban User'
                                  : 'Ban User'}
                            </button>

                            {/* Permanently remove an inactive regular user account. */}
                            <button
                              type="button"
                              className="admin-user-delete-button"
                              disabled={
                                account.role === 'admin' ||
                                updatingUserId !== null ||
                                updatingBanId !== null ||
                                deletingUserId !== null
                              }
                              onClick={() => void handleDeleteUser(account)}
                            >
                              {deletingUserId === account.id
                                ? 'Deleting...'
                                : 'Delete User'}
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>
      </main>
    </>
  )
}
