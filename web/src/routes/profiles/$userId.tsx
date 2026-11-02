import { Link, createFileRoute } from '@tanstack/react-router'
import { getSocialProfile } from '#/lib/social.functions'
import { FriendActions } from '#/components/friend-actions'

export const Route = createFileRoute('/profiles/$userId')({
  loader: ({ params }) => getSocialProfile({ data: params.userId }),
  head: () => ({ meta: [{ title: 'Explorer profile | Capstone' }] }),
  pendingComponent: () => (
    <main className="auth-page social-page">
      <p role="status">Loading explorers…</p>
    </main>
  ),
  errorComponent: ({ reset }) => (
    <main className="auth-page social-page">
      <p role="alert">Unable to load this page. Please try again.</p>
      <button className="auth-button" onClick={reset}>
        Try again
      </button>
      <p>
        <Link to="/">Back to the map</Link>
      </p>
    </main>
  ),
  component: Profile,
})

function Profile() {
  const profile = Route.useLoaderData()
  if (!profile)
    return (
      <main className="auth-page social-page">
        <Link to="/">Back to the map</Link>
        <h1 className="display-title">Profile not found</h1>
        <p>This explorer may no longer have an account.</p>
      </main>
    )
  const comparing = profile.viewerId !== null && profile.viewerId !== profile.id
  const shared = profile.places.filter(
    (place) => place.theirs && place.yours,
  ).length
  const yoursOnly = profile.places.filter(
    (place) => place.yours && !place.theirs,
  ).length
  const theirsOnly = profile.places.filter(
    (place) => place.theirs && !place.yours,
  ).length
  return (
    <>
      <nav className="page-nav" aria-label="Page">
        <Link to="/">Back to the map</Link>
        {profile.viewerId && (
          <Link to="/friends" search={{ q: '' }}>
            Friends and rankings
          </Link>
        )}
      </nav>
      <main className="auth-page social-page">
        <h1 className="display-title">{profile.name}</h1>
        <dl className="profile-stats">
          <div>
            <dt>Total points</dt>
            <dd>{profile.points}</dd>
          </div>
          <div>
            <dt>Places visited</dt>
            <dd>{profile.visitCount}</dd>
          </div>
        </dl>
        {comparing && (
          <FriendActions
            key={profile.id}
            userId={profile.id}
            viewerId={profile.viewerId!}
            connection={profile.friendship}
          />
        )}
        <section aria-labelledby="places-title">
          <h2 id="places-title" className="display-title">
            {comparing ? 'Compare places visited' : 'Places visited'}
          </h2>
          <p>
            Each place counts once after a photo is accepted. Pending and
            rejected photos do not count.
          </p>
          {comparing && (
            <p className="comparison-summary">
              {shared} shared · {yoursOnly} only you · {theirsOnly} only{' '}
              {profile.name}
            </p>
          )}
          {profile.places.length === 0 ? (
            <p>
              No confirmed visits yet. <Link to="/">Explore the map</Link> to
              find a place to visit.
            </p>
          ) : (
            <div className="social-table-wrap">
              <table className="social-table">
                <caption className="sr-only">
                  {comparing
                    ? `Places visited by you and ${profile.name}`
                    : `Places visited by ${profile.name}`}
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Place</th>
                    {comparing && <th scope="col">You</th>}
                    <th scope="col">{comparing ? profile.name : 'Visit'}</th>
                  </tr>
                </thead>
                <tbody>
                  {profile.places.map((place) => (
                    <tr key={place.id}>
                      <th scope="row">{place.name}</th>
                      {comparing && (
                        <td>{place.yours ? 'Visited' : 'Not yet'}</td>
                      )}
                      <td>{place.theirs ? 'Visited' : 'Not yet'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {!profile.viewerId && (
            <p>
              <Link to="/login">Sign in</Link> to add friends and compare your
              visits.
            </p>
          )}
        </section>
      </main>
    </>
  )
}
