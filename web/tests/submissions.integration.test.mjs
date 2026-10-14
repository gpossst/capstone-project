import assert from 'node:assert/strict'
import { randomInt, randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { fromCrossJSON } from 'seroval'
import { createDefaultSerovalPlugins } from '@tanstack/router-core/ssr/client'

// Run only against an isolated, migrated local D1/R2 dev server.
const origin = process.env.SUBMISSIONS_TEST_ORIGIN ?? 'http://localhost:3001'
assert.ok(['localhost', '127.0.0.1'].includes(new URL(origin).hostname))

async function signup() {
  const response = await fetch(`${origin}/api/auth/sign-up/email`, {
    method: 'POST',
    headers: {
      Origin: origin,
      'Content-Type': 'application/json',
      'cf-connecting-ip': `198.18.${randomInt(256)}.${randomInt(1, 255)}`,
    },
    body: JSON.stringify({
      name: 'Submission integration test',
      email: `submissions-${randomUUID()}@example.com`,
      password: 'Testing-passphrase-123!',
    }),
  })
  assert.equal(response.status, 200, await response.clone().text())
  return response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(';')[0])
    .join('; ')
}

async function serverFunction(name, cookie, form) {
  const module = await (
    await fetch(`${origin}/src/lib/submissions.functions.ts`)
  ).text()
  const id = module.match(
    new RegExp(`${name}[\\s\\S]*?createClientRpc\\("([^"\\n]+)`),
  )?.[1]
  assert.ok(id, 'Integration test requires the Vite dev server')
  const response = await fetch(`${origin}/_serverFn/${id}`, {
    method: form ? 'POST' : 'GET',
    headers: {
      Origin: origin,
      'x-tsr-serverFn': 'true',
      Accept: 'application/json',
      ...(cookie ? { Cookie: cookie } : {}),
    },
    ...(form ? { body: form } : {}),
  })
  const body = await response.json()
  return {
    status: response.status,
    ...fromCrossJSON(body, { plugins: createDefaultSerovalPlugins() }),
  }
}

const photoBytes = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1cAAAAASUVORK5CYII=',
  'base64',
)
function uploadForm(location, fields = {}, bytes = photoBytes) {
  const form = new FormData()
  for (const [key, value] of Object.entries({
    locationId: location.id,
    latitude: location.latitude,
    longitude: location.longitude,
    accuracy: 5,
    ...fields,
  })) {
    if (value !== null) form.set(key, String(value))
  }
  form.set('photo', new File([bytes], 'location.png', { type: 'image/png' }))
  return form
}

test('upload proximity, validation, ownership, private R2 photos and account history', async () => {
  // Read released markers using the existing map endpoint.
  const module = await (
    await fetch(`${origin}/src/lib/locations.functions.ts`)
  ).text()
  const id = module.match(/createClientRpc\("([^"]+)/)?.[1]
  const locationsResponse = await fetch(`${origin}/_serverFn/${id}`, {
    headers: {
      Origin: origin,
      'x-tsr-serverFn': 'true',
      Accept: 'application/json',
    },
  })
  const { result: locations } = fromCrossJSON(await locationsResponse.json(), {
    plugins: createDefaultSerovalPlugins(),
  })
  assert.ok(locations.length, 'Seed a released location first')
  const location = locations[0]

  const anonymous = await serverFunction(
    'submitPhoto',
    undefined,
    uploadForm(location),
  )
  assert.equal(anonymous.status, 401)
  assert.ok(anonymous.error)
  assert.equal((await serverFunction('getMySubmissions')).status, 401)

  const cookie = await signup()
  for (const [fields, bytes, message] of [
    [{ latitude: location.latitude + 0.001 }, photoBytes, /within 100 feet/],
    [{ locationId: 999999 }, photoBytes, /unavailable/],
    [
      { locationId: 100001, latitude: 37.2296, longitude: -80.4139 },
      photoBytes,
      /unavailable/,
    ],
    [{ latitude: null }, photoBytes, /Missing latitude/],
    [{}, new Uint8Array([1, 2, 3]), /does not match/],
  ]) {
    const rejected = await serverFunction(
      'submitPhoto',
      cookie,
      uploadForm(location, fields, bytes),
    )
    assert.ok(rejected.error)
    assert.match(rejected.error.message, message)
  }
  assert.deepEqual(
    (await serverFunction('getMySubmissions', cookie)).result,
    [],
  )

  const uploaded = await serverFunction(
    'submitPhoto',
    cookie,
    uploadForm(location),
  )
  assert.equal(uploaded.status, 200)
  assert.equal(uploaded.result.status, 'pending')
  const history = (await serverFunction('getMySubmissions', cookie)).result
  assert.equal(history.length, 1)
  assert.equal(history[0].id, uploaded.result.id)
  assert.equal(history[0].locationId, location.id)
  assert.equal(history[0].locationName, location.name)

  const photoPath = history[0].photoUrl
  const photo = await fetch(`${origin}${photoPath}`, {
    headers: { Cookie: cookie },
  })
  assert.equal(photo.status, 200)
  assert.equal(photo.headers.get('content-type'), 'image/png')
  assert.equal(photo.headers.get('cache-control'), 'private, no-store')
  assert.equal(photo.headers.get('x-content-type-options'), 'nosniff')
  assert.deepEqual(Buffer.from(await photo.arrayBuffer()), photoBytes)
  assert.equal((await fetch(`${origin}${photoPath}`)).status, 401)

  const otherCookie = await signup()
  assert.deepEqual(
    (await serverFunction('getMySubmissions', otherCookie)).result,
    [],
  )
  assert.equal(
    (await fetch(`${origin}${photoPath}`, { headers: { Cookie: otherCookie } }))
      .status,
    404,
  )
  const account = await fetch(`${origin}/account`, {
    headers: { Cookie: cookie },
  })
  assert.equal(account.status, 200)
  const html = await account.text()
  assert.ok(html.includes('Your submissions'))
  assert.ok(html.includes(location.name))
  assert.ok(html.includes('pending'))
})
