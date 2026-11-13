import { useState } from 'react'
import {
  Link,
  createFileRoute,
  redirect,
  useRouter,
} from '@tanstack/react-router'
import { getSession } from '#/lib/auth.functions'
import {
  getAdminAccess,
  getAdminData,
  reviewSubmission,
} from '#/lib/submission-review.functions'

type DashboardData = Awaited<ReturnType<typeof getAdminData>>
type Submission = DashboardData['submissions'][number]

export const Route = createFileRoute('/admin/submissions')({
  beforeLoad: async () => {
    if (!(await getSession())) throw redirect({ to: '/login' })
    if (!(await getAdminAccess())) throw redirect({ to: '/account' })
  },
  loader: () => getAdminData(),
  head: () => ({ meta: [{ title: 'Submission review | Capstone' }] }),
  pendingComponent: () => (
    <main className="submission-review-page">
      <p role="status">Loading submission review…</p>
    </main>
  ),
  errorComponent: ({ error, reset }) => (
    <main className="submission-review-page">
      <h1>Submission review unavailable</h1>
      <p role="alert">
        {error instanceof Error
          ? error.message
          : 'Unable to load submission review.'}
      </p>
      <button onClick={reset}>Try again</button>
    </main>
  ),
  component: AdminDashboard,
})

function formatDate(value: Date) {
  return new Date(value).toLocaleString('en-US', {
    dateStyle: 'medium',
    timeStyle: 'short',
  })
}

function AdminDashboard() {
  const data = Route.useLoaderData()
  const router = useRouter()
  const [status, setStatus] = useState('pending')
  const [locationId, setLocationId] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const filtered = data.submissions.filter(
    (row) =>
      (!status || row.status === status) &&
      (!locationId || String(row.locationId) === locationId),
  )
  async function mutate(action: () => Promise<unknown>, success: string) {
    setBusy(true)
    setError('')
    setMessage('')
    try {
      await action()
      await router.invalidate()
      setMessage(success)
      return true
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : 'Unable to save. Check your connection and try again.',
      )
      return false
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <nav className="page-nav" aria-label="Page">
        <Link to="/">Back to the map</Link>
        <Link to="/admin">Admin dashboard</Link>
      </nav>
      <main className="submission-review-page">
        <header className="admin-header">
          <div>
            <h1>Submission review</h1>
            <p>Review photo submissions from the map.</p>
          </div>
        </header>
        {error && (
          <p role="alert" className="auth-error">
            {error}
          </p>
        )}
        <p role="status" className="admin-feedback">
          {busy ? 'Saving changes…' : message}
        </p>
        <section aria-labelledby="admin-submissions-title">
          <h2 id="admin-submissions-title">Submission review</h2>
          <div className="admin-toolbar">
            <label>
              Status
              <select
                value={status}
                onChange={(event) => setStatus(event.target.value)}
              >
                <option value="pending">Pending</option>
                <option value="accepted">Accepted</option>
                <option value="rejected">Rejected</option>
                <option value="">All statuses</option>
              </select>
            </label>
            <label>
              Location
              <select
                value={locationId}
                onChange={(event) => setLocationId(event.target.value)}
              >
                <option value="">All locations</option>
                {data.locations.map((location) => (
                  <option key={location.id} value={location.id}>
                    {location.name}
                  </option>
                ))}
              </select>
            </label>
            <p>
              {filtered.length}{' '}
              {filtered.length === 1 ? 'submission' : 'submissions'}
            </p>
          </div>
          {filtered.length === 0 ? (
            <p className="admin-empty">
              No submissions match these filters. Choose another status or
              location to see more.
            </p>
          ) : (
            <ul className="admin-submissions">
              {filtered.map((submission) => (
                <ReviewItem
                  key={submission.id}
                  submission={submission}
                  busy={busy}
                  onReview={(decision, reviewNote) =>
                    mutate(
                      () =>
                        reviewSubmission({
                          data: {
                            id: submission.id,
                            status: decision,
                            reviewNote,
                          },
                        }),
                      `Submission ${decision}.`,
                    )
                  }
                />
              ))}
            </ul>
          )}
        </section>
      </main>
    </>
  )
}

function ReviewItem({
  submission,
  busy,
  onReview,
}: {
  submission: Submission
  busy: boolean
  onReview: (status: 'accepted' | 'rejected', note: string) => Promise<boolean>
}) {
  const [note, setNote] = useState(submission.reviewNote ?? '')
  const receivesMoney =
    submission.compensation === 'money' &&
    submission.status !== 'rejected' &&
    (submission.moneyWinnerId === submission.id ||
      (!submission.moneyWinnerId && submission.status === 'pending'))
  return (
    <li className="admin-review">
      <div className="admin-review-photos">
        {Array.from({ length: submission.photoCount }, (_, n) => {
          const src = `/api/submissions/${submission.id}/photo?n=${n}`
          const label =
            submission.photoCount > 1
              ? ` (${n + 1} of ${submission.photoCount})`
              : ''
          return (
            <a
              key={n}
              href={src}
              target="_blank"
              rel="noreferrer"
              aria-label={`Open full photo of ${submission.locationName} by ${submission.userName}${label}`}
            >
              <img
                src={src}
                alt={`Submission for ${submission.locationName}${label}`}
                loading="lazy"
                width="320"
                height="240"
              />
            </a>
          )
        })}
      </div>
      <div>
        <div className="admin-section-heading">
          <h3>{submission.locationName}</h3>
          <span
            className={`submission-status submission-status-${submission.status}`}
          >
            {submission.status}
          </span>
        </div>
        <p>
          {submission.userName} · {submission.userEmail}
        </p>
        <p>
          {submission.status === 'rejected'
            ? '0 points · photo not accepted'
            : submission.status === 'accepted'
              ? `${(submission.awardedPoints ?? 0).toLocaleString('en-US')} points earned for this place`
              : submission.awardedPoints !== null
                ? '0 additional points · already earned for this place'
                : `${submission.points.toLocaleString('en-US')} points if accepted`}
        </p>
        <p>
          <strong>
            {receivesMoney
              ? submission.status === 'pending'
                ? 'Venmo: $5 if accepted'
                : 'Venmo: $5 award'
              : 'Venmo: No payment required'}
          </strong>
          {receivesMoney && (
            <>
              <br />
              {submission.venmoUsername
                ? `Account: @${submission.venmoUsername}`
                : 'No Venmo account saved. Ask the submitter to add it on their account page.'}
            </>
          )}
        </p>
        <p>
          <time dateTime={new Date(submission.createdAt).toISOString()}>
            {formatDate(submission.createdAt)}
          </time>
        </p>
        <p className="admin-coordinates">
          Submitted at {submission.latitude}, {submission.longitude} · GPS
          accuracy {Math.round(submission.accuracy)} m
        </p>
        {submission.status === 'pending' ? (
          <fieldset disabled={busy}>
            <label htmlFor={`note-${submission.id}`}>
              Review note <span>(optional, visible to the submitter)</span>
            </label>
            <textarea
              id={`note-${submission.id}`}
              value={note}
              maxLength={2000}
              rows={3}
              onChange={(event) => setNote(event.target.value)}
            />
            <div className="admin-actions">
              <button
                className="auth-button"
                onClick={() => void onReview('accepted', note)}
              >
                Accept
              </button>
              <button
                className="admin-danger"
                onClick={() => void onReview('rejected', note)}
              >
                Reject
              </button>
            </div>
          </fieldset>
        ) : (
          submission.reviewNote && (
            <p className="admin-review-note">{submission.reviewNote}</p>
          )
        )}
      </div>
    </li>
  )
}
