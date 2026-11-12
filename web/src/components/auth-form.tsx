import { useState } from 'react'
import { Link, useRouter } from '@tanstack/react-router'
import type { FormEvent } from 'react'
import { authClient } from '#/lib/auth-client'

export function AuthForm({ mode }: { mode: 'login' | 'signup' }) {
  const signup = mode === 'signup'
  const router = useRouter()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending) return
    const data = new FormData(event.currentTarget)
    setPending(true)
    setError('')
    try {
      const credentials = {
        email: String(data.get('email')).trim(),
        password: String(data.get('password')),
      }

      const result = signup
        ? await authClient.signUp.email({
            ...credentials,
            name: String(data.get('username')).trim(),
            callbackURL: `${window.location.origin}/verify-email?verified=1`,
          })
        : await authClient.signIn.email(credentials)

      if (result.error) {
        setError(
          result.error.message ||
            'Unable to sign in. Check your details and try again.',
        )
        return
      }
      await router.invalidate()
      // New accounts land on the map's welcome dialog.
      await router.navigate(
        signup ? { to: '/', hash: 'welcome' } : { to: '/account' },
      )
    } catch {
      setError('Unable to connect. Please try again.')
    } finally {
      setPending(false)
    }
  }

  return (
    <>
      <nav className="page-nav" aria-label="Page">
        <Link to="/">Back to the map</Link>
      </nav>
      <main className="auth-page">
        <section className="auth-panel" aria-labelledby="auth-title">
          <h1 id="auth-title" className="display-title">
            {signup ? 'Create your account' : 'Welcome back'}
          </h1>
          <p className="auth-description">
            {signup
              ? 'A place of your own, wherever you go.'
              : 'Sign in to your account and keep exploring.'}
          </p>
          <form onSubmit={submit} className="auth-form" aria-busy={pending}>
            <fieldset disabled={pending}>
              {signup && (
                <>
                  <label>
                    Username
                    <input
                      name="username"
                      autoComplete="username"
                      autoCapitalize="none"
                      spellCheck={false}
                      required
                      minLength={3}
                      maxLength={30}
                      pattern="[A-Za-z0-9._]+"
                      aria-describedby="username-hint"
                    />
                  </label>
                  <p id="username-hint" className="auth-hint">
                    Shown to other players. It doesn’t need to be your real
                    name.
                  </p>
                </>
              )}
              <label>
                Email
                <input
                  name="email"
                  type="email"
                  autoComplete="email"
                  required
                  maxLength={254}
                />
              </label>
              <label>
                Password
                <input
                  name="password"
                  type="password"
                  autoComplete={signup ? 'new-password' : 'current-password'}
                  required
                  minLength={signup ? 12 : undefined}
                  maxLength={128}
                  aria-describedby={signup ? 'password-hint' : undefined}
                />
              </label>
              {signup && (
                <p id="password-hint" className="auth-hint">
                  Use at least 12 characters.
                </p>
              )}
              {error && (
                <p role="alert" className="auth-error">
                  {error}
                </p>
              )}

              <button className="auth-button" type="submit">
                {pending
                  ? 'Please wait…'
                  : signup
                    ? 'Create account'
                    : 'Sign in'}
              </button>
            </fieldset>
          </form>

          {/* Show password recovery only on the login page. */}
          {!signup && (
            <p className="auth-switch">
              <Link to="/forgot-password">Forgot your password?</Link>
            </p>
          )}

          {/* Allow users to request or resend email verification. */}
          <p className="auth-switch">
            <Link to="/verify-email">Need to verify your email?</Link>
          </p>

          <p className="auth-switch">
            {signup ? 'Already have an account? ' : 'New here? '}
            <Link to={signup ? '/login' : '/signup'}>
              {signup ? 'Sign in' : 'Create an account'}
            </Link>
          </p>
        </section>
      </main>
    </>
  )
}
