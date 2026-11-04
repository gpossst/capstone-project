import { Link, createFileRoute, redirect } from '@tanstack/react-router'
import { getSession } from '#/lib/auth.functions'
import { getMySubmissions } from '#/lib/submissions.functions'

export const Route = createFileRoute('/notifications')({
  beforeLoad: async () => {
    if (!(await getSession())) throw redirect({ to: '/login' })
  },
  loader: () => getMySubmissions(),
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
  const submissions = Route.useLoaderData()
  const acceptedLocationIds = new Set(
    submissions
      .filter((submission) => submission.status === 'accepted')
      .map((submission) => submission.locationId),
  )
  return (
    <>
      <nav className="page-nav" aria-label="Page">
        <Link to="/">Back to the map</Link>
        <Link to="/account">Your account</Link>
      </nav>
      <main className="auth-page social-page">
        <h1 className="display-title">Notifications</h1>
        <p className="social-intro">
          Your photo submissions and review decisions, newest first.
        </p>
        {submissions.length === 0 ? (
          <p>
            No submissions yet. <Link to="/">Visit a marker on the map</Link>{' '}
            and upload a photo when you’re within 100 feet.
          </p>
        ) : (
          <ul className="submission-list notifications-list">
            {submissions.map((submission) => (
              <li key={submission.id}>
                <a
                  href={submission.photoUrl}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={`Open your photo of ${submission.locationName}`}
                >
                  <img
                    src={submission.photoUrl}
                    alt={`Your submission for ${submission.locationName}`}
                    loading="lazy"
                    width="112"
                    height="112"
                  />
                </a>
                <div>
                  <h2>{submission.locationName}</h2>
                  <span
                    className={`submission-status submission-status-${submission.status}`}
                  >
                    {submission.status}
                  </span>
                  <p>
                    <time
                      dateTime={new Date(submission.createdAt).toISOString()}
                    >
                      {new Date(submission.createdAt).toLocaleDateString(
                        'en-US',
                        {
                          year: 'numeric',
                          month: 'short',
                          day: 'numeric',
                          timeZone: 'UTC',
                        },
                      )}
                    </time>
                  </p>
                  <p>
                    {submission.status === 'rejected'
                      ? '0 points · photo not accepted'
                      : submission.status === 'accepted'
                        ? `${(submission.awardedPoints ?? 0).toLocaleString('en-US')} points earned for this place`
                        : acceptedLocationIds.has(submission.locationId)
                          ? '0 additional points · already earned for this place'
                          : `${submission.points.toLocaleString('en-US')} points awaiting approval`}
                  </p>
                  {submission.reviewNote && (
                    <p>Review note: {submission.reviewNote}</p>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </main>
    </>
  )
}
