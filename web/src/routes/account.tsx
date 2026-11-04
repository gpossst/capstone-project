import { Link, createFileRoute, redirect } from '@tanstack/react-router'
import { useState } from 'react'
import type { FormEvent } from 'react'
import { getMyVenmoEmail, saveMyVenmoEmail } from '#/lib/account.functions'
import { getSession } from '#/lib/auth.functions'
import { summarizeVisitedLocations } from '#/lib/trips'
import { getMyPoints } from '#/lib/trips.functions'
import { getMySubmissions } from '#/lib/submissions.functions'
import { getAdminAccess } from '#/lib/submission-review.functions'
import SignOutButton from '#/integrations/better-auth/sign-out-button'

export const Route = createFileRoute('/account')({
  beforeLoad: async () => {
    const session = await getSession()
    if (!session) throw redirect({ to: '/login' })
    return { user: session.user, isAdmin: await getAdminAccess() }
  },
  loader: async () => {
    const [submissions, points, venmoEmail] = await Promise.all([
      getMySubmissions(),
      getMyPoints(),
      getMyVenmoEmail(),
    ])
    return { submissions, points, venmoEmail }
  },
  head: () => ({ meta: [{ title: 'Your profile | Capstone' }] }),
  component: Account,
})

function Account() {
  const { user, isAdmin } = Route.useRouteContext()
  const { submissions, points, venmoEmail } = Route.useLoaderData()
  const visitedPlaces = summarizeVisitedLocations(submissions)
  return (
    <>
      <nav className="page-nav" aria-label="Page">
        <Link to="/">Back to the map</Link>
      </nav>
      <main className="auth-page account-page">
        <section className="auth-panel">
          <h1 className="display-title">Your profile</h1>
          <dl className="account-details">
            <dt>Name</dt>
            <dd>{user.name}</dd>
            <dt>Email</dt>
            <dd>{user.email}</dd>
          </dl>
          <VenmoEmailForm initialEmail={venmoEmail} />
          <p>
            <strong>{points.toLocaleString('en-US')} points earned</strong>
          </p>
          {isAdmin && (
            <p>
              <Link to="/admin">Admin dashboard</Link>
            </p>
          )}
          <SignOutButton />
        </section>
        <section
          className="account-submissions"
          aria-labelledby="visited-title"
        >
          <h2 id="visited-title" className="display-title">
            Places you’ve visited
          </h2>
          {visitedPlaces.length === 0 ? (
            <p>
              Your visited places will appear here once a photo is accepted.
            </p>
          ) : (
            <ul className="submission-list">
              {visitedPlaces.map((place) => (
                <li key={place.id}>
                  <div>
                    <h3>{place.name}</h3>
                    <p>{place.points.toLocaleString('en-US')} points earned</p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>
    </>
  )
}

function VenmoEmailForm({ initialEmail }: { initialEmail: string | null }) {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending) return
    const email = String(
      new FormData(event.currentTarget).get('venmoEmail'),
    ).trim()
    setPending(true)
    setError('')
    setMessage('')
    try {
      await saveMyVenmoEmail({ data: email })
      setMessage(email ? 'Venmo email saved.' : 'Venmo email removed.')
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : 'Unable to save. Please try again.',
      )
    } finally {
      setPending(false)
    }
  }

  return (
    <form className="auth-form" onSubmit={submit} aria-busy={pending}>
      <fieldset disabled={pending}>
        <label>
          Venmo email
          <input
            name="venmoEmail"
            type="email"
            autoComplete="off"
            defaultValue={initialEmail ?? ''}
            maxLength={254}
            aria-describedby="venmo-email-hint"
            onChange={() => {
              setError('')
              setMessage('')
            }}
          />
        </label>
        <p id="venmo-email-hint" className="auth-hint">
          Enter the email associated with your Venmo account. Leave blank and
          save to remove it.
        </p>
        {error && (
          <p role="alert" className="auth-error">
            {error}
          </p>
        )}
        <button className="auth-button" type="submit">
          {pending ? 'Saving…' : 'Save Venmo email'}
        </button>
        <p role="status" className="auth-hint">
          {message}
        </p>
      </fieldset>
    </form>
  )
}
