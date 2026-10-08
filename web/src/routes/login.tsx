import { createFileRoute, redirect } from '@tanstack/react-router'
import { AuthForm } from '#/components/auth-form'
import { getSession } from '#/lib/auth.functions'

export const Route = createFileRoute('/login')({
  beforeLoad: async () => {
    if (await getSession()) throw redirect({ to: '/account' })
  },
  head: () => ({ meta: [{ title: 'Sign in | Capstone' }] }),
  component: () => <AuthForm mode="login" />,
})
