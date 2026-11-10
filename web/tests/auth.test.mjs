import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'

// Run against `npm run dev` with migrated local D1. Never target production.
const origin = process.env.AUTH_TEST_ORIGIN ?? 'http://localhost:3000'
assert.ok(['localhost', '127.0.0.1'].includes(new URL(origin).hostname))
const email = `auth-test-${randomUUID()}@example.com`
const password = 'Test-only-passphrase-123!'
const username = `auth_${randomUUID().slice(0, 8)}`

async function request(path, body, cookie, headers = {}) {
  return fetch(`${origin}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: {
      'Content-Type': 'application/json',
      Origin: origin,
      ...(cookie ? { Cookie: cookie } : {}),
      ...headers,
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    redirect: 'manual',
  })
}

function cookies(response) {
  return response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(';')[0])
    .join('; ')
}

test('D1 auth: sign-up, session, invalid credentials, sign-in, sign-out, CSRF', async () => {
  const anonymous = await request('/api/auth/get-session')
  assert.equal(anonymous.status, 200)
  assert.equal(await anonymous.json(), null)

  const protectedPage = await request('/account')
  assert.equal(protectedPage.status, 307)
  assert.equal(protectedPage.headers.get('location'), '/login')

  const badUsername = await request('/api/auth/sign-up/email', {
    name: 'Real Name',
    email,
    password,
  })
  assert.equal(badUsername.status, 400)

  const shortPassword = await request('/api/auth/sign-up/email', {
    name: 'test_user',
    email,
    password: 'short',
  })
  assert.equal(shortPassword.status, 400)

  const signup = await request('/api/auth/sign-up/email', {
    name: username,
    email,
    password,
  })
  assert.equal(signup.status, 200, await signup.clone().text())
  let cookie = cookies(signup)
  assert.ok(cookie.includes('better-auth.session_token='))
  assert.ok(signup.headers.get('set-cookie').includes('HttpOnly'))
  const session = await request('/api/auth/get-session', undefined, cookie)
  assert.equal((await session.json()).user.email, email)
  const account = await request('/account', undefined, cookie)
  assert.equal(account.status, 200)
  assert.ok((await account.text()).includes(username))

  const csrf = await request('/api/auth/sign-out', {}, cookie, {
    Origin: 'https://untrusted.example',
  })
  assert.equal(csrf.status, 403)
  const signout = await request('/api/auth/sign-out', {}, cookie)
  assert.equal(signout.status, 200)
  const revoked = await request('/api/auth/get-session', undefined, cookie)
  assert.equal(await revoked.json(), null)

  const wrong = await request('/api/auth/sign-in/email', {
    email,
    password: 'Wrong-password-123!',
  })
  assert.equal(wrong.status, 401)
  const login = await request('/api/auth/sign-in/email', { email, password })
  assert.equal(login.status, 200, await login.clone().text())
  cookie = cookies(login)
  const persisted = await request('/api/auth/get-session', undefined, cookie)
  assert.equal((await persisted.json()).user.email, email)
  assert.equal((await request('/api/auth/sign-out', {}, cookie)).status, 200)
})
