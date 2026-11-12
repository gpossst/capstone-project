
/**
 * Forgot Password Page
 *
 * Allows users to request a secure password-reset link.
 * Better Auth generates the token and handles its expiration.
 *
 * During local development, the link is printed in the
 * server terminal instead of being emailed.
 */

import { useState } from 'react'
import type { FormEvent } from 'react'
import { createFileRoute, Link } from '@tanstack/react-router'
import { authClient } from '#/lib/auth-client'

export const Route = createFileRoute('/forgot-password')({
  head: () => ({
    meta: [{ title: 'Forgot password | VT Bounty' }],
  }),
  component: ForgotPasswordPage,
})

function ForgotPasswordPage() {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState(false)

  /**
   * Request a password-reset email.
   *
   * Display a generic success message so the interface does
   * not reveal whether an email address belongs to an account.
   */
  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending) return

    const form = new FormData(event.currentTarget)
    const email = String(form.get('email') ?? '').trim()

    setPending(true)
    setError('')
    setSuccess(false)

    try {
      const result = await authClient.requestPasswordReset({
        email,
        redirectTo: `${window.location.origin}/reset-password`,
      })

      if (result.error) {
        // Avoid displaying account-specific information.
        setError('Unable to process your request. Please try again.')
        return
      }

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
        <section className="auth-panel" aria-labelledby="forgot-title">
          <h1 id="forgot-title" className="display-title">
            Forgot your password?
          </h1>

          <p className="auth-description">
            Enter your email address to request a password-reset link.
          </p>

          {success ? (
            <>
              <p role="status" className="auth-hint">
                If an account exists with that email address, a password-reset
                link has been requested.
              </p>

              <p className="auth-switch">
                <Link to="/login">Return to sign in</Link>
              </p>
            </>
          ) : (
            <form
              className="auth-form"
              onSubmit={handleSubmit}
              aria-busy={pending}
            >
              <fieldset disabled={pending}>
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

                {error && (
                  <p role="alert" className="auth-error">
                    {error}
                  </p>
                )}

                <button className="auth-button" type="submit">
                  {pending ? 'Please wait...' : 'Request password reset'}
                </button>
              </fieldset>
            </form>
          )}
        </section>
      </main>
    </>
  )
}