import { Link, createFileRoute, redirect } from '@tanstack/react-router'
import { getSession } from '#/lib/auth.functions'
import { getMyNotifications } from '#/lib/notifications.functions'

export const Route = createFileRoute('/notifications')({
  beforeLoad: async () => {
    if (!(await getSession())) throw redirect({ to: '/login' })
  },
  loader: () => getMyNotifications(),
  head: () => ({ meta: [{ title: 'Notifications | Capstone' }] }),
  pendingComponent: () => (
    <main className="auth-page social-page">
      <p role="status">Loading notifications…</p>
    </main>
  ),
  errorComponent: ({ reset }) => (
    <main className="auth-page social-page">
      <p role="alert">Unable to load notifications. Please try again.</p>
      <button className="auth-button" onClick={reset}>
        Try again
      </button>
      <p>
        <Link to="/account">Back to your account</Link>
      </p>
    </main>
  ),
  component: Notifications,
})

function Notifications() {
  const notifications = Route.useLoaderData()
  return (
    <>
      <nav className="page-nav" aria-label="Page">
        <Link to="/">Back to the map</Link>
        <Link to="/account">Your account</Link>
      </nav>
      <main className="auth-page social-page">
        <h1 className="display-title">Notifications</h1>
        <p className="social-intro">
          Updates on your photo submissions, newest first.
        </p>
        {notifications.length === 0 ? (
          <p>
            No notifications yet. When a submission is accepted or rejected,
            you’ll see the decision here.
          </p>
        ) : (
          <ul className="submission-list notifications-list">
            {notifications.map((notification) => (
              <li key={notification.id}>
                <div>
                  <h2>
                    Your submission for {notification.locationName} was{' '}
                    {notification.status}.
                  </h2>
                  <span
                    className={`submission-status submission-status-${notification.status}`}
                  >
                    {notification.status}
                  </span>
                  <p>
                    <time
                      dateTime={new Date(notification.reviewedAt).toISOString()}
                    >
                      {new Date(notification.reviewedAt).toLocaleString(
                        'en-US',
                        {
                          dateStyle: 'medium',
                          timeStyle: 'short',
                          timeZone: 'UTC',
                        },
                      )}{' '}
                      UTC
                    </time>
                  </p>
                  {notification.reviewNote && (
                    <p>Review note: {notification.reviewNote}</p>
                  )}
                  <a
                    href={`/api/submissions/${notification.id}/photo`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    View your photo of {notification.locationName}
                  </a>
                </div>
              </li>
            ))}
          </ul>
        )}
      </main>
    </>
  )
}
