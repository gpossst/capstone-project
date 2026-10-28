
import {
  Link,
  createFileRoute,
  redirect,
} from '@tanstack/react-router'

import { getSession } from '#/lib/auth.functions'
import { getAdminDashboard } from '#/lib/admin.functions'

/**
 * Admin Dashboard Route
 *
 * Provides the main landing page for administrators.
 * Requires an authenticated session and an administrator
 * role before dashboard information can be displayed.
 */
export const Route = createFileRoute('/admin/')({
  // Redirect visitors who are not signed in.
  beforeLoad: async () => {
    const session = await getSession()

    if (!session) {
      throw redirect({ to: '/login' })
    }
  },

  // Verify the admin role on the server before loading data.
  loader: () => getAdminDashboard(),

  head: () => ({
    meta: [{ title: 'Admin Dashboard | Capstone' }],
  }),

  // Display an error if authorization or loading fails.
  errorComponent: () => (
    <main className="auth-page">
      <section className="auth-panel">
        <h1 className="display-title">
          Admin dashboard unavailable
        </h1>
        <p>
          You may not have administrator access, or the
          dashboard could not be loaded.
        </p>
        <Link to="/">Return to the map</Link>
      </section>
    </main>
  ),

  component: AdminDashboard,
})

/**
 * Main administrator dashboard.
 *
 * Displays the available management areas.
 * Individual management features will be added
 * as separate admin routes in future stages.
 */
function AdminDashboard() {
  const admin = Route.useLoaderData()

  return (
    <main className="auth-page admin-page">
      <Link to="/" className="auth-map-link">
        Back to the map
      </Link>

      <section className="auth-panel">
        <h1 className="display-title">
          Admin Dashboard
        </h1>

        <p>
          Welcome to the Capstone administration panel.
        </p>

        <p>
          Signed in with administrator role:
          {' '}
          <strong>{admin.role}</strong>
        </p>
      </section>

      <section
        className="account-submissions"
        aria-labelledby="admin-management-title"
      >
        <h2
          id="admin-management-title"
          className="display-title"
        >
          Management
        </h2>

        <div className="admin-sections">

          {/* Location Management */}
          <section className="auth-panel">
            <h3>Locations</h3>

            <p>
              Create, edit, and delete map locations.
              Configure descriptions, coordinates,
              and release dates.
            </p>

            <p>Management tools coming soon.</p>
          </section>

          {/* Submission Management */}
          <section className="auth-panel">
            <h3>Submissions</h3>

            <p>
              Review submitted photos, inspect their
              locations, and accept or reject submissions.
            </p>

            <p>Management tools coming soon.</p>
          </section>

          {/* User Management */}
          <section className="auth-panel">
            <h3>Users</h3>

            <p>
              View registered users and manage
              administrator permissions.
            </p>

            <p>Management tools coming soon.</p>
          </section>

        </div>
      </section>
    </main>
  )
}
