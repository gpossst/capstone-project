import { useState } from 'react'
import { Link, useRouter } from '@tanstack/react-router'
import { authClient } from '#/lib/auth-client'

export default function BetterAuthHeader({
  showAccountLink = true,
}: {
  showAccountLink?: boolean
}) {
  const { data: session, isPending } = authClient.useSession()
  const router = useRouter()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')

  async function signOut() {
    setPending(true)
    setError('')
    try {
      const result = await authClient.signOut()
      if (result.error) {
        setError('Unable to sign out. Please try again.')
        return
      }
      await router.invalidate()
      await router.navigate({ to: '/' })
    } catch {
      setError('Unable to connect. Please try again.')
    } finally {
      setPending(false)
    }
  }

  return (
    <div className="account-menu">
      {isPending ? (
        <span role="status">Loading account…</span>
      ) : !session ? (
        <Link to="/login">Sign in</Link>
      ) : (
        <>
          {showAccountLink && <Link to="/account">{session.user.name}</Link>}
          <Link to="/notifications">Notifications</Link>
          <Link to="/friends" search={{ q: '' }}>
            Friends
          </Link>
          <button type="button" onClick={signOut} disabled={pending}>
            {pending ? 'Signing out…' : 'Sign out'}
          </button>
        </>
      )}
      {error && (
        <p role="alert" className="auth-error">
          {error}
        </p>
      )}
    </div>
  )
}
