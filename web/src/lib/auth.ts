import { env } from 'cloudflare:workers'
import { betterAuth } from 'better-auth/minimal'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { tanstackStartCookies } from 'better-auth/tanstack-start'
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
