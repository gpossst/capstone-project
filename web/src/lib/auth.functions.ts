import { createServerFn, createServerOnlyFn } from '@tanstack/react-start'
import { getRequestHeaders } from '@tanstack/react-start/server'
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
  if (!session) throw new Response('Unauthorized', { status: 401 })
  return session
})
