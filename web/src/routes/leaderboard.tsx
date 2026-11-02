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
    <main className="auth-page leaderboard-page">
      <nav aria-label="Leaderboard navigation" className="leaderboard-nav">
        <Link to="/" className="auth-map-link">
          Back to the map
        </Link>
        <Link to={data.signedIn ? '/account' : '/login'}>
          {data.signedIn ? 'Your account' : 'Sign in'}
        </Link>
      </nav>
      <section
        className="account-submissions"
        aria-labelledby="leaderboard-title"
      >
        <h1 id="leaderboard-title" className="display-title">
          Leaderboard
        </h1>
        <p>
          Earn 1 point per completed 0.01 mile traveled while routing. Stop
          routing, then submit a photo at your destination. Points are awarded
          when an admin accepts it, once per location, in the week of approval.
        </p>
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
        <p>
          Week of {date(data.weekStart)}. Resets{' '}
          <time dateTime={new Date(data.resetsAt).toISOString()}>
            {date(data.resetsAt)} at 00:00 UTC
          </time>
          .
        </p>
        <p>
          Weekly winners receive a permanent winner badge. Tied winners each
          receive one.
        </p>
        <section
          className="leaderboard-standing"
          aria-labelledby="your-rank-title"
          aria-live="polite"
        >
          <h2 id="your-rank-title">
            Your {period === 'weekly' ? 'weekly' : 'all-time'} standing
          </h2>
          {me ? (
            <>
              <p>
                <strong>Rank #{me.rank}</strong> · {me.points} points
              </p>
              {me.targetName !== null && me.pointsNeeded !== null ? (
                <p>
                  {me.pointsNeeded} more{' '}
                  {me.pointsNeeded === 1 ? 'point' : 'points'} to overtake{' '}
                  {me.targetName}. That’s {(me.pointsNeeded / 100).toFixed(2)}{' '}
                  more miles of accepted route distance.
                </p>
              ) : me.points > 0 ? (
                <p>You’re in the lead. Keep exploring!</p>
              ) : (
                <p>Get your first photo accepted to start scoring.</p>
              )}
            </>
          ) : (
            <p>
              <Link to="/login">Sign in</Link> to see your rank and points
              needed to move up.
            </p>
          )}
        </section>
        <table className="leaderboard-table">
          <caption>
            {period === 'weekly' ? 'This week’s' : 'All-time'} top 10
            {me && me.position > 10 ? ' and your position' : ''}. Equal scores
            share a rank.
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
        {ranking.top.length === 0 && (
          <p>
            No players yet. <Link to="/signup">Create an account</Link> to join.
          </p>
        )}
        <section
          className="leaderboard-rewards"
          aria-labelledby="winners-title"
        >
          <h2 id="winners-title">Latest weekly winners</h2>
          {data.winners.length === 0 ? (
            <p>
              The first badges will be awarded after a week with accepted
              locations ends.
            </p>
          ) : (
            <ul>
              {data.winners.map((winner) => (
                <li key={winner.userId}>
                  {winner.name} · {winner.points} points · {winner.reward} for
                  the week of {date(winner.weekStart)}
                </li>
              ))}
            </ul>
          )}
          {data.signedIn && (
            <>
              <h2>Your rewards</h2>
              {data.myRewards.length === 0 ? (
                <p>
                  Finish a week in first place to earn your first winner badge.
                </p>
              ) : (
                <ul>
                  {data.myRewards.map((reward) => (
                    <li key={reward.weekStart}>
                      {reward.reward} · Week of {date(reward.weekStart)} ·{' '}
                      {reward.points} points
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </section>
      </section>
    </main>
  )
}
