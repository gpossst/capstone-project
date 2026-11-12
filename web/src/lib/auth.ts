import { env } from 'cloudflare:workers'
import { betterAuth } from 'better-auth/minimal'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { tanstackStartCookies } from 'better-auth/tanstack-start'
import { APIError } from 'better-auth/api'
import { isUsernameTaken, validateUsername } from '#/lib/account'
import { getDb } from '#/db'
import * as schema from '#/db/schema'
import { admin } from 'better-auth/plugins'
import {
  adminAccessControl,
  administratorRole,
  regularUserRole,
} from '#/lib/admin.permissions'

/**
 * Sends authentication emails using Resend.
 *
 * This function handles both email verification and password resets.
 * API credentials are stored in environment variables rather than
 * being included directly in the source code.
 *
 * Throws an error when delivery fails so authentication does not
 * silently report success without sending an email.
 */
async function sendAuthEmail(
  recipient: string,
  purpose: 'verification' | 'password reset',
  url: string,
): Promise<void> {
  const apiKey = env.RESEND_API_KEY
  const fromEmail = env.RESEND_FROM_EMAIL

  // Never attempt delivery without the required configuration.
  if (!apiKey || !fromEmail) {
    throw new Error('Resend email delivery is not configured.')
  }

  const subject =
    purpose === 'verification'
      ? 'Verify your VT Bounty email'
      : 'Reset your VT Bounty password'

  const message =
    purpose === 'verification'
      ? 'Verify your email address by opening the following link:'
      : 'Reset your password by opening the following link:'

  // Send an email using Resend's HTTPS API.
  // Cloudflare Workers supports fetch without an additional package.
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: fromEmail,
      to: [recipient],
      subject,
      text: `${message}\n\n${url}\n\nIf you did not request this, you can ignore this email.`,
    }),
  })

  // Stop and report a delivery error if Resend rejects the request.
  if (!response.ok) {
    throw new Error(
      `Resend failed to send the ${purpose} email (HTTP ${response.status}).`,
    )
  }
}



export function getAuth() {
  if (!env.BETTER_AUTH_SECRET || env.BETTER_AUTH_SECRET.length < 32) {
    throw new Error(
      'Set BETTER_AUTH_SECRET to a random value of at least 32 characters.',
    )
  }
  if (!env.BETTER_AUTH_URL) {
    throw new Error('Set BETTER_AUTH_URL to the application origin.')
  }

  return betterAuth({
    appName: 'Capstone',
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.BETTER_AUTH_URL,
    database: drizzleAdapter(getDb(), {
      provider: 'sqlite',
      schema,
      transaction: false,
    }),

    emailAndPassword: {
      enabled: true,
      minPasswordLength: 12,
      maxPasswordLength: 128,

      // Keep existing accounts able to sign in during local testing.
      // We will require verification after real email delivery works.
      requireEmailVerification: false,

      /**
       * Generate a secure password-reset link.
       * Better Auth creates and validates the reset token.
       */
      sendResetPassword: async ({ user, url }) => {
        sendAuthEmail(user.email, 'password reset', url)
      },

      // Invalidate existing login sessions after a password reset.
      revokeSessionsOnPasswordReset: true,

      // Password-reset links expire after one hour.
      resetPasswordTokenExpiresIn: 60 * 60,
    },


    emailVerification: {
      /**
       * Generate a verification link whenever a user signs up.
       * During local development, the link appears in the
       * server terminal instead of being emailed.
       */
      sendVerificationEmail: async ({ user, url }) => {
        sendAuthEmail(user.email, 'verification', url)
      },

      // Send verification links automatically to new accounts.
      sendOnSignUp: true,

      // Verification links expire after one hour.
      expiresIn: 60 * 60,
    },
    session: { expiresIn: 60 * 60 * 24 * 7, updateAge: 60 * 60 * 24 },
    rateLimit: { enabled: true, storage: 'database', window: 60, max: 100 },
    advanced: { ipAddress: { ipAddressHeaders: ['cf-connecting-ip'] } },
    databaseHooks: {
      user: {
        create: {
          before: async (user) => {
            let name: string
            try {
              name = validateUsername(user.name)
            } catch (error) {
              throw new APIError('BAD_REQUEST', {
                message: (error as Error).message,
              })
            }
            // ponytail: check-then-insert race; add a unique index on lower(name) once legacy duplicate names are renamed.
            if (await isUsernameTaken(env.DB, name)) {
              throw new APIError('BAD_REQUEST', {
                message: 'That username is taken.',
              })
            }
            return { data: { ...user, name } }
          },
        },
        update: {
          // Renames go through saveMyUsername, which enforces uniqueness.
          before: async (user) => {
            if (user.name !== undefined) {
              throw new APIError('BAD_REQUEST', {
                message: 'Change your username from your profile page.',
              })
            }
          },
        },
      },
    },
    plugins: [
      admin({
        defaultRole: 'user',

        ac: adminAccessControl,

        roles: {
          admin: administratorRole,
          user: regularUserRole,
        },
      }),
      tanstackStartCookies(),
    ],
  })
}
