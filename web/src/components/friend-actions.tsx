import { useState } from 'react'
import { useRouter } from '@tanstack/react-router'
import { changeFriendship } from '#/lib/social.functions'

type Connection = {
  status: 'pending' | 'accepted'
  requested_by: string
} | null

export function FriendActions({
  userId,
  viewerId,
  connection,
}: {
  userId: string
  viewerId: string
  connection: Connection
}) {
  const router = useRouter()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  async function change(action: 'request' | 'accept' | 'remove') {
    setPending(true)
    setError('')
    try {
      await changeFriendship({ data: { userId, action } })
      await router.invalidate()
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to update friends. Try again.',
      )
    } finally {
      setPending(false)
    }
  }
  const incoming =
    connection?.status === 'pending' && connection.requested_by !== viewerId
  return (
    <div className="friend-actions">
      {!connection ? (
        <button
          className="auth-button"
          disabled={pending}
          onClick={() => void change('request')}
        >
          Add friend
        </button>
      ) : (
        <>
          <span>
            {connection.status === 'accepted'
              ? 'Friends'
              : incoming
                ? 'Wants to be friends'
                : 'Request sent'}
          </span>
          {incoming && (
            <button
              className="auth-button"
              disabled={pending}
              onClick={() => void change('accept')}
            >
              Accept request
            </button>
          )}
          <button
            className="social-text-button"
            disabled={pending}
            onClick={() => void change('remove')}
          >
            {connection.status === 'accepted'
              ? 'Remove friend'
              : incoming
                ? 'Decline'
                : 'Cancel request'}
          </button>
        </>
      )}
      {pending && <span role="status">Updating…</span>}
      {error && (
        <p role="alert" className="auth-error">
          {error}
        </p>
      )}
    </div>
  )
}
