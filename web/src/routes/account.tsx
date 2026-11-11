import {
  Link,
  createFileRoute,
  redirect,
  useRouter,
} from '@tanstack/react-router'
import { useId, useMemo, useState } from 'react'
import type { ComponentProps, FormEvent } from 'react'
import {
  getMyVenmoUsername,
  saveMyUsername,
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
  const router = useRouter()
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
            <dt>Email</dt>
            <dd>{user.email}</dd>
          </dl>
          <SettingForm
            label="Username"
            initial={user.name}
            hint="Shown to other players. It doesn’t need to be your real name."
            required
            minLength={3}
            maxLength={30}
            pattern="[A-Za-z0-9._]+"
            save={async (username) => {
              await saveMyUsername({ data: username })
              await router.invalidate()
              return 'Username saved.'
            }}
          />
          <SettingForm
            label="Venmo username"
            initial={venmoUsername ?? ''}
            hint="Enter your Venmo username so we can pay you. It is never shared with anyone except competition administrators. Leave blank and save to remove it."
            maxLength={31}
            placeholder="@username"
            save={async (username) => {
              await saveMyVenmoUsername({ data: username })
              return username
                ? 'Venmo username saved.'
                : 'Venmo username removed.'
            }}
          />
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

function SettingForm({
  label,
  initial,
  hint,
  save,
  ...input
}: {
  label: string
  initial: string
  hint: string
  save: (value: string) => Promise<string>
} & Pick<
  ComponentProps<'input'>,
  'required' | 'minLength' | 'maxLength' | 'pattern' | 'placeholder'
>) {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const hintId = useId()

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending) return
    const value = String(new FormData(event.currentTarget).get('value')).trim()
    setPending(true)
    setError('')
    setMessage('')
    try {
      setMessage(await save(value))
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
          {label}
          <input
            {...input}
            name="value"
            type="text"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            defaultValue={initial}
            aria-describedby={hintId}
            onChange={() => {
              setError('')
              setMessage('')
            }}
          />
        </label>
        <p id={hintId} className="auth-hint">
          {hint}
        </p>
        {error && (
          <p role="alert" className="auth-error">
            {error}
          </p>
        )}
        <button className="auth-button" type="submit">
          {pending ? 'Saving…' : `Save ${label.toLowerCase()}`}
        </button>
        <p role="status" className="auth-hint">
          {message}
        </p>
      </fieldset>
    </form>
  )
}
