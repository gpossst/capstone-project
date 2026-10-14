import { createServerFn, createServerOnlyFn } from '@tanstack/react-start'
import {
  getRequestHeaders,
  setResponseStatus,
} from '@tanstack/react-start/server'
import { getAuth } from './auth'

export const getSession = createServerFn({ method: 'GET' }).handler(
  async () => {
    return getAuth().api.getSession({ headers: getRequestHeaders() })
  },
)

// Call this inside every server function that reads or writes private data.
export const requireSession = createServerOnlyFn(async () => {
  const session = await getAuth().api.getSession({
    headers: getRequestHeaders(),
  })
  if (!session) {
    setResponseStatus(401)
    throw new Error('Sign in to continue.')
  }
  return session
})
