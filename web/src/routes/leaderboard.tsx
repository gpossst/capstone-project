import { Link, createFileRoute } from '@tanstack/react-router'
import { Info, X } from 'lucide-react'
import { getLeaderboard } from '#/lib/leaderboard.functions'
import type { Ranking } from '#/lib/leaderboard'

export const Route = createFileRoute('/leaderboard')({
  loader: () => getLeaderboard(),
  head: () => ({ meta: [{ title: 'Leaderboard | Capstone' }] }),
  pendingComponent: () => (
    <main className="auth-page">
      <p role="status">Loading rankings…</p>
    </main>
  ),
  errorComponent: ({ reset }) => (
    <main className="auth-page">
      <p role="alert">Unable to load rankings. Please try again.</p>
      <button type="button" onClick={reset}>
        Try again
      </button>
      <p>
        <Link to="/">Back to the map</Link>
      </p>
    </main>
  ),
  component: Leaderboard,
})

function RankingRow({ entry, isYou }: { entry: Ranking; isYou: boolean }) {
  return (
    <tr className={isYou ? 'leaderboard-you' : undefined}>
      <td>{entry.rank}</td>
      <th scope="row">
        <Link to="/profiles/$userId" params={{ userId: entry.userId }}>
          {entry.name}
          {isYou && ' (you)'}
        </Link>
      </th>
      <td>{entry.points}</td>
    </tr>
  )
}

function Leaderboard() {
  const { top, me, signedIn } = Route.useLoaderData()

  return (
    <>
      <nav className="page-nav" aria-label="Page">
        <Link to="/">Back to the map</Link>
        <Link to={signedIn ? '/account' : '/login'}>
          {signedIn ? 'Your account' : 'Sign in'}
        </Link>
      </nav>
      <main className="auth-page leaderboard-page">
        <section
          className="account-submissions"
          aria-labelledby="leaderboard-title"
        >
          <header className="leaderboard-header">
            <h1 id="leaderboard-title" className="display-title">
              Leaderboard
            </h1>
            <button
              type="button"
              className="leaderboard-scoring-button"
              popoverTarget="scoring"
            >
              <Info size={18} aria-hidden="true" />
              How scoring works
            </button>
          </header>
          <section
            className="leaderboard-prizes"
            aria-labelledby="prizes-title"
          >
            <h2 id="prizes-title">
              The competition ends Wednesday, Nov 18. The top three win
            </h2>
            <ol>
              <li>
                1st <strong>$30</strong>
              </li>
              <li>
                2nd <strong>$20</strong>
              </li>
              <li>
                3rd <strong>$10</strong>
              </li>
            </ol>
          </section>
          <div
            id="scoring"
            popover="auto"
            className="leaderboard-scoring"
            role="dialog"
            aria-labelledby="scoring-title"
          >
            <div className="map-selected-header">
              <h2 id="scoring-title">How scoring works</h2>
              <button
                type="button"
                className="map-selected-close"
                popoverTarget="scoring"
                popoverTargetAction="hide"
                aria-label="Close"
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>
            <ul>
              <li>
                Earn 1 point per 0.01 mile traveled while routing to a marker.
              </li>
              <li>
                Submit a photo when you arrive. Points count once an admin
                approves it, once per location.
              </li>
            </ul>
          </div>
          <p className="leaderboard-me" aria-live="polite">
            {me ? (
              <>
                <strong>
                  #{me.rank} · {me.points}{' '}
                  {me.points === 1 ? 'point' : 'points'}
                </strong>
                <span>
                  {me.targetName !== null && me.pointsNeeded !== null
                    ? `${me.pointsNeeded} more ${me.pointsNeeded === 1 ? 'point' : 'points'} (${(me.pointsNeeded / 100).toFixed(2)} mi) to overtake ${me.targetName}`
                    : me.points > 0
                      ? 'You’re in the lead'
                      : 'Get your first photo approved to start scoring'}
                </span>
              </>
            ) : (
              <span>
                <Link to="/login">Sign in</Link> to see your rank
              </span>
            )}
          </p>
          {top.length === 0 ? (
            <p>
              No players yet. <Link to="/signup">Create an account</Link> to
              join.
            </p>
          ) : (
            <table className="leaderboard-table">
              <caption className="sr-only">
                Top 10{me && me.position > 10 ? ' and your position' : ''}.
                Equal scores share a rank.
              </caption>
              <thead>
                <tr>
                  <th scope="col">Rank</th>
                  <th scope="col">Player</th>
                  <th scope="col">Points</th>
                </tr>
              </thead>
              <tbody>
                {top.map((entry) => (
                  <RankingRow
                    key={entry.userId}
                    entry={entry}
                    isYou={entry.userId === me?.userId}
                  />
                ))}
                {me && me.position > 10 && (
                  <>
                    <tr>
                      <td colSpan={3} className="leaderboard-gap">
                        …
                      </td>
                    </tr>
                    <RankingRow entry={me} isYou />
                  </>
                )}
              </tbody>
            </table>
          )}
        </section>
      </main>
    </>
  )
}
