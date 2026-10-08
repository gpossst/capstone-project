import { createFileRoute, redirect } from '@tanstack/react-router'
import { AuthForm } from '#/components/auth-form'
import { getSession } from '#/lib/auth.functions'

export const Route = createFileRoute('/signup')({
  beforeLoad: async () => {
    if (await getSession()) throw redirect({ to: '/account' })
  },
  head: () => ({ meta: [{ title: 'Create account | Capstone' }] }),
  component: () => <AuthForm mode="signup" />,
})
