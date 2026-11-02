import { useEffect, useState } from 'react'
import { Link, createFileRoute, useRouter } from '@tanstack/react-router'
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

function date(value: number) {
  return new Date(value).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  })
}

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
  const data = Route.useLoaderData()
  const router = useRouter()
  const [period, setPeriod] = useState<'weekly' | 'allTime'>('weekly')
  const ranking = data[period]
  const me = ranking.me

  useEffect(() => {
    const timeout = window.setTimeout(
      () => {
        void router.invalidate()
      },
      Math.max(0, data.resetsAt - Date.now()) + 1000,
    )
    return () => window.clearTimeout(timeout)
  }, [data.resetsAt, router])

  return (
    <>
      <nav className="page-nav" aria-label="Page">
        <Link to="/">Back to the map</Link>
        <Link to={data.signedIn ? '/account' : '/login'}>
          {data.signedIn ? 'Your account' : 'Sign in'}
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
            <div
              className="leaderboard-period"
              role="group"
              aria-label="Ranking period"
            >
              <button
                type="button"
                aria-pressed={period === 'weekly'}
                onClick={() => setPeriod('weekly')}
              >
                This week
              </button>
              <button
                type="button"
                aria-pressed={period === 'allTime'}
                onClick={() => setPeriod('allTime')}
              >
                All time
              </button>
            </div>
          </header>
          <dl className="leaderboard-summary">
            <div className="leaderboard-summary-rank" aria-live="polite">
              <dt>Your {period === 'weekly' ? 'weekly' : 'all-time'} rank</dt>
              {me ? (
                <>
                  <dd>
                    #{me.rank} · {me.points}{' '}
                    {me.points === 1 ? 'point' : 'points'}
                  </dd>
                  <dd>
                    {me.targetName !== null && me.pointsNeeded !== null
                      ? `${me.pointsNeeded} more ${me.pointsNeeded === 1 ? 'point' : 'points'} (${(me.pointsNeeded / 100).toFixed(2)} mi) to overtake ${me.targetName}`
                      : me.points > 0
                        ? 'You’re in the lead'
                        : 'Get your first photo accepted to start scoring'}
                  </dd>
                </>
              ) : (
                <dd>
                  <Link to="/login">Sign in</Link> to see your rank
                </dd>
              )}
            </div>
            <div>
              <dt>Week resets</dt>
              <dd>
                <time dateTime={new Date(data.resetsAt).toISOString()}>
                  {date(data.resetsAt)}
                </time>
              </dd>
              <dd>At 00:00 UTC</dd>
            </div>
            <div>
              <dt>Latest {data.winners.length > 1 ? 'winners' : 'winner'}</dt>
              {data.winners.length === 0 ? (
                <dd>None yet</dd>
              ) : (
                <>
                  <dd>
                    {data.winners.map((winner) => winner.name).join(', ')}
                  </dd>
                  <dd>
                    {data.winners[0].points} points · Week of{' '}
                    {date(data.winners[0].weekStart)}
                  </dd>
                </>
              )}
            </div>
            {data.signedIn && (
              <div>
                <dt>Your badges</dt>
                <dd>{data.myRewards.length}</dd>
                <dd>
                  {data.myRewards.length === 0
                    ? 'Finish a week in first place'
                    : `Latest: week of ${date(data.myRewards[0].weekStart)}`}
                </dd>
              </div>
            )}
          </dl>
          {ranking.top.length === 0 ? (
            <p>
              No players yet. <Link to="/signup">Create an account</Link> to
              join.
            </p>
          ) : (
            <table className="leaderboard-table">
              <caption className="sr-only">
                {period === 'weekly' ? 'This week’s' : 'All-time'} top 10
                {me && me.position > 10 ? ' and your position' : ''}. Equal
                scores share a rank.
              </caption>
              <thead>
                <tr>
                  <th scope="col">Rank</th>
                  <th scope="col">Player</th>
                  <th scope="col">Points</th>
                </tr>
              </thead>
              <tbody>
                {ranking.top.map((entry) => (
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
          {data.myRewards.length > 0 && (
            <details className="leaderboard-details">
              <summary>Your badge history</summary>
              <ul>
                {data.myRewards.map((reward) => (
                  <li key={reward.weekStart}>
                    {reward.reward} · Week of {date(reward.weekStart)} ·{' '}
                    {reward.points} points
                  </li>
                ))}
              </ul>
            </details>
          )}
          <details className="leaderboard-details">
            <summary>How scoring works</summary>
            <ul>
              <li>
                Earn 1 point per completed 0.01 mile traveled while routing.
              </li>
              <li>Stop routing, then submit a photo at your destination.</li>
              <li>
                Points are awarded when an admin accepts it, once per location,
                in the week of approval.
              </li>
              <li>
                Weekly winners receive a permanent badge. Tied winners each
                receive one.
              </li>
              <li>Equal scores share a rank.</li>
            </ul>
          </details>
        </section>
      </main>
    </>
  )
}
