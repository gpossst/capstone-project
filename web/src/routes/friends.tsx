import { useState } from 'react'
import { Link, createFileRoute, redirect } from '@tanstack/react-router'
import { getSession } from '#/lib/auth.functions'
import { getFriends } from '#/lib/social.functions'
import { FriendActions } from '#/components/friend-actions'

export const Route = createFileRoute('/friends')({
  validateSearch: (search: Record<string, unknown>) => ({
    q: typeof search.q === 'string' ? search.q.slice(0, 80) : '',
  }),
  beforeLoad: async () => {
    if (!(await getSession())) throw redirect({ to: '/login' })
  },
  loaderDeps: ({ search }) => ({ q: search.q }),
  loader: ({ deps }) => getFriends({ data: deps.q }),
  head: () => ({ meta: [{ title: 'Friends | Capstone' }] }),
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
  component: Friends,
})

function Friends() {
  const { connections, people, rankings, userId } = Route.useLoaderData()
  const { q } = Route.useSearch()
  const navigate = Route.useNavigate()
  const [query, setQuery] = useState(q)
  const requests = connections.filter((c) => c.status === 'pending')
  return (
    <>
      <nav className="page-nav" aria-label="Page">
        <Link to="/">Back to the map</Link>
        <Link to="/account">Your account</Link>
        <Link to="/profiles/$userId" params={{ userId }}>
          Your public profile
        </Link>
      </nav>
      <main className="auth-page social-page">
        <h1 className="display-title">Friends</h1>
        <p className="social-intro">
          Explore together. See where you stand and find your next place to
          visit.
        </p>
        <section aria-labelledby="rankings-title">
          <h2 id="rankings-title" className="display-title">
            Friend rankings
          </h2>
          <p>
            Ranked by total points. Equal points share a rank. Visits count
            distinct confirmed places.
          </p>
          <div className="social-table-wrap">
            <table className="social-table">
              <caption className="sr-only">
                You and your friends, ranked by points
              </caption>
              <thead>
                <tr>
                  <th scope="col">Rank</th>
                  <th scope="col">Explorer</th>
                  <th scope="col">Points</th>
                  <th scope="col">Places visited</th>
                </tr>
              </thead>
              <tbody>
                {rankings.map((person) => (
                  <tr
                    key={person.id}
                    className={
                      person.id === userId ? 'social-current-user' : undefined
                    }
                  >
                    <td>{person.rank}</td>
                    <th scope="row">
                      <Link
                        to="/profiles/$userId"
                        params={{ userId: person.id }}
                      >
                        {person.name}
                        {person.id === userId ? ' (you)' : ''}
                      </Link>
                    </th>
                    <td>{person.points}</td>
                    <td>{person.visitCount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {rankings.length === 1 && (
            <p>Add friends below to compare your progress.</p>
          )}
        </section>
        {requests.length > 0 && (
          <section aria-labelledby="requests-title">
            <h2 id="requests-title" className="display-title">
              Friend requests
            </h2>
            <ul className="social-list">
              {requests.map((person) => (
                <li key={person.id}>
                  <Link to="/profiles/$userId" params={{ userId: person.id }}>
                    {person.name}
                  </Link>
                  <FriendActions
                    userId={person.id}
                    viewerId={userId}
                    connection={person}
                  />
                </li>
              ))}
            </ul>
          </section>
        )}
        <section aria-labelledby="find-title">
          <h2 id="find-title" className="display-title">
            Find friends
          </h2>
          <form
            className="social-search"
            onSubmit={(event) => {
              event.preventDefault()
              void navigate({ search: { q: query.trim() } })
            }}
          >
            <label htmlFor="friend-search">Search by username</label>
            <div>
              <input
                id="friend-search"
                type="search"
                value={query}
                maxLength={80}
                onChange={(event) => setQuery(event.target.value)}
              />
              <button className="auth-button" type="submit">
                Search
              </button>
            </div>
          </form>
          {q && (
            <>
              <p role="status">
                {people.length === 30
                  ? 'Showing the first 30 matches. Narrow your search to find more.'
                  : `${people.length} ${people.length === 1 ? 'person' : 'people'} found.`}
              </p>
              <ul className="social-list">
                {people.map((person) => (
                  <li key={person.id}>
                    <div>
                      <Link
                        to="/profiles/$userId"
                        params={{ userId: person.id }}
                      >
                        {person.name}
                      </Link>
                      <p>
                        {person.points} points · {person.visitCount} places
                        visited
                      </p>
                    </div>
                    <FriendActions
                      userId={person.id}
                      viewerId={userId}
                      connection={
                        connections.find((c) => c.id === person.id) ?? null
                      }
                    />
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      </main>
    </>
  )
}
