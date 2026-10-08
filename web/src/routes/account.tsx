import { Link, createFileRoute, redirect } from '@tanstack/react-router'
import { getSession } from '#/lib/auth.functions'
import BetterAuthHeader from '#/integrations/better-auth/header-user'

export const Route = createFileRoute('/account')({
  beforeLoad: async () => {
    const session = await getSession()
    if (!session) throw redirect({ to: '/login' })
    return { user: session.user }
  },
  head: () => ({ meta: [{ title: 'Your account | Capstone' }] }),
  component: Account,
})

function Account() {
  const { user } = Route.useRouteContext()
  return (
    <main className="auth-page">
      <Link to="/" className="auth-map-link">
        Back to the map
      </Link>
      <section className="auth-panel">
        <h1 className="display-title">Your account</h1>
        <dl className="account-details">
          <dt>Name</dt>
          <dd>{user.name}</dd>
          <dt>Email</dt>
          <dd>{user.email}</dd>
        </dl>
        <BetterAuthHeader />
      </section>
    </main>
  )
}
