import { Link, createFileRoute, redirect } from '@tanstack/react-router'
import { getSession } from '#/lib/auth.functions'
import { getMySubmissions } from '#/lib/submissions.functions'
import BetterAuthHeader from '#/integrations/better-auth/header-user'

export const Route = createFileRoute('/account')({
  beforeLoad: async () => {
    const session = await getSession()
    if (!session) throw redirect({ to: '/login' })
    return { user: session.user }
  },
  loader: () => getMySubmissions(),
  head: () => ({ meta: [{ title: 'Your account | Capstone' }] }),
  component: Account,
})

function Account() {
  const { user } = Route.useRouteContext()
  const submissions = Route.useLoaderData()
  return (
    <main className="auth-page account-page">
      <Link to="/" className="auth-map-link">
        Back to the map
      </Link>
      <section className="auth-panel">
        <h1 className="display-title">Your account</h1>
        <dl className="account-details">
          <dt>Name</dt>
          <dd>{user.name}</dd>
          <dt>Email</dt>
          <dd>{user.email}</dd>
        </dl>
        <BetterAuthHeader />
      </section>
      <section
        className="account-submissions"
        aria-labelledby="submissions-title"
      >
        <h2 id="submissions-title" className="display-title">
          Your submissions
        </h2>
        {submissions.length === 0 ? (
          <p>
            No submissions yet. <Link to="/">Visit a marker on the map</Link>{' '}
            and upload a photo when you’re within 100 feet.
          </p>
        ) : (
          <ul className="submission-list">
            {submissions.map((submission) => (
              <li key={submission.id}>
                <a
                  href={`/api/submissions/${submission.id}/photo`}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={`Open your photo of ${submission.locationName}`}
                >
                  <img
                    src={`/api/submissions/${submission.id}/photo`}
                    alt={`Your submission for ${submission.locationName}`}
                    loading="lazy"
                    width="112"
                    height="112"
                  />
                </a>
                <div>
                  <h3>{submission.locationName}</h3>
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
                  {submission.reviewNote && <p>{submission.reviewNote}</p>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  )
}
