
/**
 * Email Verification Page
 *
 * Allows users to request or resend an email-verification link.
 *
 * During local development, Better Auth writes the generated
 * verification link to the development server terminal.
 *
 * Better Auth validates the verification token when the user
 * opens the link. This page handles the redirect afterward.
 */

import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { Link, createFileRoute } from '@tanstack/react-router'
import { authClient } from '#/lib/auth-client'

export const Route = createFileRoute('/verify-email')({
  head: () => ({
    meta: [{ title: 'Verify email | VT Bounty' }],
  }),
  component: VerifyEmailPage,
})

function VerifyEmailPage() {
  const [email, setEmail] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState(false)
  const [verified, setVerified] = useState(false)
  const [invalidLink, setInvalidLink] = useState(false)

  /**
   * Read Better Auth's redirect result after the user opens
   * a verification link.
   *
   * Valid links redirect here with verified=1.
   * Invalid or expired links include an error parameter.
   */
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)

    if (params.has('error')) {
      setInvalidLink(true)
    } else if (params.get('verified') === '1') {
      setVerified(true)
    }
  }, [])

  /**
   * Request a verification link for the supplied email.
   *
   * Use a generic confirmation message to avoid revealing
   * whether an email address is registered.
   */
  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending) return

    setPending(true)
    setError('')
    setSuccess(false)
    setInvalidLink(false)

    try {
      const result = await authClient.sendVerificationEmail({
        email: email.trim(),
        callbackURL: `${window.location.origin}/verify-email?verified=1`,
      })

      if (result.error) {
        setError('Unable to request verification. Please try again.')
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
        <Link to="/">Back to the map</Link>
      </nav>

      <main className="auth-page">
        <section
          className="auth-panel"
          aria-labelledby="verify-email-title"
        >
          <h1 id="verify-email-title" className="display-title">
            Verify your email
          </h1>

          {verified ? (
            <>
              <p className="auth-description" role="status">
                Your email address has been verified successfully.
              </p>

              <p className="auth-switch">
                <Link to="/account">Go to your account</Link>
              </p>

              <p className="auth-switch">
                <Link to="/login">Sign in</Link>
              </p>
            </>
          ) : (
            <>
              <p className="auth-description">
                Enter your email address to request a verification
                link or resend an existing one.
              </p>

              {invalidLink && (
                <p role="alert" className="auth-error">
                  The verification link is invalid or has expired.
                  Request a new link below.
                </p>
              )}

              {success && (
                <p role="status" className="auth-hint">
                  If the address is eligible for verification,
                  a verification link has been requested.
                </p>
              )}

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
                      value={email}
                      onChange={(event) => setEmail(event.target.value)}
                      autoComplete="email"
                      maxLength={254}
                      required
                    />
                  </label>

                  {error && (
                    <p role="alert" className="auth-error">
                      {error}
                    </p>
                  )}

                  <button className="auth-button" type="submit">
                    {pending ? 'Please wait...' : 'Send verification link'}
                  </button>
                </fieldset>
              </form>

              <p className="auth-switch">
                <Link to="/login">Back to sign in</Link>
              </p>
            </>
          )}
        </section>
      </main>
    </>
  )
}
