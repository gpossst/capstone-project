import { Link, createFileRoute } from '@tanstack/react-router'
import { getLeaderboard } from '#/lib/users.functions'

export const Route = createFileRoute('/leaderboard')({
  loader: () => getLeaderboard(),
  head: () => ({ meta: [{ title: 'Leaderboard | Capstone' }] }),
  component: Leaderboard,
})

function Leaderboard() {
  const users = Route.useLoaderData()
  return (
    <main className="auth-page account-page">
      <Link to="/" className="auth-map-link">
        Back to the map
      </Link>
      <section className="auth-panel leaderboard-panel">
        <h1 className="display-title">Leaderboard</h1>
        <p className="auth-description">
          The top 10 explorers by earned points.
        </p>
        {users.length === 0 ? (
          <p>No explorers yet. Join and start your first trip.</p>
        ) : (
          <ol className="leaderboard-list" aria-label="Top 10 explorers">
            {users.map((user, index) => (
              <li key={user.id}>
                <Link to="/users/$userId" params={{ userId: user.id }}>
                  <span
                    className="leaderboard-rank"
                    aria-label={`Rank ${index + 1}`}
                  >
                    {index + 1}
                  </span>
                  <span className="leaderboard-name">{user.name}</span>
                  <strong>{user.points.toLocaleString('en-US')} points</strong>
                </Link>
              </li>
            ))}
          </ol>
        )}
      </section>
    </main>
  )
}
