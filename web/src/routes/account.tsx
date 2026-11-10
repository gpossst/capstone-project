import { Link, createFileRoute, redirect } from '@tanstack/react-router'
import { useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import {
  getMyVenmoUsername,
  saveMyVenmoUsername,
} from '#/lib/account.functions'
import { getSession } from '#/lib/auth.functions'
import { summarizeVisitedLocations } from '#/lib/trips'
import { getMyPoints } from '#/lib/trips.functions'
import { getMySubmissions } from '#/lib/submissions.functions'
import { getMyVisitedPhotos } from '#/lib/social.functions'
import { VisitedPlacesMap } from '#/components/visited-places-map'
import { getAdminAccess } from '#/lib/submission-review.functions'
import SignOutButton from '#/integrations/better-auth/sign-out-button'

export const Route = createFileRoute('/account')({
  beforeLoad: async () => {
    const session = await getSession()
    if (!session) throw redirect({ to: '/login' })
    return { user: session.user, isAdmin: await getAdminAccess() }
  },
  loader: async () => {
    const [submissions, points, venmoUsername, photos] = await Promise.all([
      getMySubmissions(),
      getMyPoints(),
      getMyVenmoUsername(),
      getMyVisitedPhotos(),
    ])
    return { submissions, points, venmoUsername, photos }
  },
  head: () => ({ meta: [{ title: 'Your profile | Capstone' }] }),
  component: Account,
})

function Account() {
  const { user, isAdmin } = Route.useRouteContext()
  const { submissions, points, venmoUsername, photos } = Route.useLoaderData()
  const mapPlaces = useMemo(() => {
    const earned = new Map(
      summarizeVisitedLocations(submissions).map((place) => [
        place.id,
        place.points,
      ]),
    )
    return photos.map((place) => ({
      ...place,
      label: `${place.name} · ${(earned.get(place.id) ?? 0).toLocaleString('en-US')} points earned`,
    }))
  }, [submissions, photos])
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
          <VenmoUsernameForm initialUsername={venmoUsername} />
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
          {mapPlaces.length === 0 ? (
            <p>
              Your visited places will appear here once a photo is accepted.
            </p>
          ) : (
            <>
              <VisitedPlacesMap places={mapPlaces} />
              <ul className="sr-only">
                {mapPlaces.map((place) => (
                  <li key={place.id}>{place.label}</li>
                ))}
              </ul>
            </>
          )}
        </section>
      </main>
    </>
  )
}

function VenmoUsernameForm({
  initialUsername,
}: {
  initialUsername: string | null
}) {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending) return
    const username = String(
      new FormData(event.currentTarget).get('venmoUsername'),
    ).trim()
    setPending(true)
    setError('')
    setMessage('')
    try {
      await saveMyVenmoUsername({ data: username })
      setMessage(username ? 'Venmo username saved.' : 'Venmo username removed.')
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
          Venmo username
          <input
            name="venmoUsername"
            type="text"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            defaultValue={initialUsername ?? ''}
            maxLength={31}
            placeholder="@username"
            aria-describedby="venmo-username-hint"
            onChange={() => {
              setError('')
              setMessage('')
            }}
          />
        </label>
        <p id="venmo-username-hint" className="auth-hint">
          Enter your Venmo username so we can pay you. Leave blank and save to
          remove it.
        </p>
        {error && (
          <p role="alert" className="auth-error">
            {error}
          </p>
        )}
        <button className="auth-button" type="submit">
          {pending ? 'Saving…' : 'Save Venmo username'}
        </button>
        <p role="status" className="auth-hint">
          {message}
        </p>
      </fieldset>
    </form>
  )
}
