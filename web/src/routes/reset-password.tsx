
/**
 * Reset Password Page
 *
 * Reads the password-reset token from the URL and submits a
 * new password to Better Auth.
 *
 * Better Auth validates token expiration and single-use
 * behavior on the server. We never modify the database
 * directly or store the reset token in local storage.
 */

import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { createFileRoute, Link } from '@tanstack/react-router'
import { authClient } from '#/lib/auth-client'

export const Route = createFileRoute('/reset-password')({
  head: () => ({
    meta: [{ title: 'Reset password | VT Bounty' }],
  }),
  component: ResetPasswordPage,
})

function ResetPasswordPage() {
  const [token, setToken] = useState<string | null>(null)
  const [invalidLink, setInvalidLink] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState(false)

  /**
   * Read the token after the component mounts in the browser.
   * Avoid accessing window during server-side rendering.
   */
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const resetToken = params.get('token')
    const resetError = params.get('error')

    if (resetError || !resetToken) {
      setInvalidLink(true)
      return
    }

    setToken(resetToken)

    // Remove the token from the visible address bar after reading it.
    // This does not invalidate the token stored in component state.
    window.history.replaceState(
      window.history.state,
      '',
      window.location.pathname,
    )
  }, [])

  /**
   * Validate and submit the user's new password.
   */
  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending || !token) return

    const form = new FormData(event.currentTarget)
    const password = String(form.get('password') ?? '')
    const confirmPassword = String(form.get('confirmPassword') ?? '')

    setError('')

    if (password.length < 12 || password.length > 128) {
      setError('Password must contain between 12 and 128 characters.')
      return
    }

    if (password !== confirmPassword) {
      setError('Passwords do not match.')
      return
    }

    setPending(true)

    try {
      const result = await authClient.resetPassword({
        token,
        newPassword: password,
      })

      if (result.error) {
        setError(
          result.error.message ||
            'Unable to reset your password. Request a new link.',
        )
        return
      }

      setToken(null)
      setSuccess(true)
    } catch {
      setError('Unable to connect. Please try again.')
    } finally {
      setPending(false)
    }
  }

  return (
    <>
      <nav className="page-nav" aria-label="Page">
        <Link to="/login">Back to sign in</Link>
      </nav>

      <main className="auth-page">
        <section className="auth-panel" aria-labelledby="reset-title">
          <h1 id="reset-title" className="display-title">
            Reset your password
          </h1>

          {success ? (
            <>
              <p role="status" className="auth-description">
                Your password has been changed successfully.
                You can now sign in with your new password.
              </p>
              <p className="auth-switch">
                <Link to="/login">Sign in</Link>
              </p>
            </>
          ) : invalidLink ? (
            <>
              <p role="alert" className="auth-error">
                This password-reset link is invalid or has expired.
              </p>
              <p className="auth-switch">
                <Link to="/forgot-password">Request another reset link</Link>
              </p>
            </>
          ) : token ? (
            <>
              <p className="auth-description">
                Choose a new password for your account.
              </p>

              <form
                className="auth-form"
                onSubmit={handleSubmit}
                aria-busy={pending}
              >
                <fieldset disabled={pending}>
                  <label>
                    New password
                    <input
                      type="password"
                      name="password"
                      autoComplete="new-password"
                      minLength={12}
                      maxLength={128}
                      required
                    />
                  </label>

                  <label>
                    Confirm new password
                    <input
                      type="password"
                      name="confirmPassword"
                      autoComplete="new-password"
                      minLength={12}
                      maxLength={128}
                      required
                    />
                  </label>

                  <p className="auth-hint">
                    Use between 12 and 128 characters.
                  </p>

                  {error && (
                    <p role="alert" className="auth-error">
                      {error}
                    </p>
                  )}

                  <button className="auth-button" type="submit">
                    {pending ? 'Resetting...' : 'Reset password'}
                  </button>
                </fieldset>
              </form>
            </>
          ) : (
            <p className="auth-description">Checking reset link...</p>
          )}
        </section>
      </main>
    </>
  )
}