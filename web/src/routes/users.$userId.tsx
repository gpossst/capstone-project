import { Link, createFileRoute, notFound } from '@tanstack/react-router'
import { getPublicProfile } from '#/lib/users.functions'

export const Route = createFileRoute('/users/$userId')({
  loader: async ({ params }) => {
    const user = await getPublicProfile({ data: params.userId })
    if (!user) throw notFound()
    return user
  },
  head: () => ({ meta: [{ title: 'Explorer profile | Capstone' }] }),
  component: PublicProfile,
  notFoundComponent: () => (
    <main className="auth-page">
      <section className="auth-panel">
        <h1 className="display-title">Profile not found</h1>
        <Link to="/leaderboard">Back to the leaderboard</Link>
      </section>
    </main>
  ),
})

function PublicProfile() {
  const user = Route.useLoaderData()
  return (
    <>
      <nav className="page-nav" aria-label="Page">
        <Link to="/leaderboard">Back to the leaderboard</Link>
      </nav>
      <main className="auth-page">
        <section className="auth-panel">
          <h1 className="display-title profile-name">{user.name}</h1>
          <p>
            <strong>{user.points.toLocaleString('en-US')} points earned</strong>
          </p>
          <p>
            1 point per 0.01 mile, awarded once per location after a submission
            is accepted.
          </p>
        </section>
      </main>
    </>
  )
}
