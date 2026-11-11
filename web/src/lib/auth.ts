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
