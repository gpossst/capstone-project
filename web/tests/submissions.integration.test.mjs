import assert from 'node:assert/strict'
import { randomInt, randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { test } from 'node:test'
import { fromCrossJSON, toJSONAsync } from 'seroval'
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
      name: `submit_${randomUUID().slice(0, 8)}`,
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

async function serverFunction(
  name,
  cookie,
  form,
  moduleName = 'submissions',
  method = form ? 'POST' : 'GET',
) {
  const module = await (
    await fetch(`${origin}/src/lib/${moduleName}.functions.ts`)
  ).text()
  const id = module.match(
    new RegExp(`${name}[\\s\\S]*?createClientRpc\\("([^"\\n]+)`),
  )?.[1]
  assert.ok(id, 'Integration test requires the Vite dev server')
  const query =
    method === 'GET' && form
      ? `?payload=${encodeURIComponent(JSON.stringify(await toJSONAsync({ data: form })))}`
      : ''
  const response = await fetch(`${origin}/_serverFn/${id}${query}`, {
    method,
    headers: {
      Origin: origin,
      'x-tsr-serverFn': 'true',
      Accept: 'application/json',
      ...(form && !(form instanceof FormData)
        ? { 'Content-Type': 'application/json' }
        : {}),
      ...(cookie ? { Cookie: cookie } : {}),
    },
    ...(form && method !== 'GET'
      ? {
          body:
            form instanceof FormData
              ? form
              : JSON.stringify(await toJSONAsync({ data: form })),
        }
      : {}),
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

async function mapLocations(cookie) {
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
      ...(cookie ? { Cookie: cookie } : {}),
    },
  })
  const { result: locations } = fromCrossJSON(await locationsResponse.json(), {
    plugins: createDefaultSerovalPlugins(),
  })
  return locations
}

async function releasedLocation() {
  const locations = await mapLocations()
  assert.ok(locations.length, 'Seed a released location first')
  return locations[0]
}

test('upload proximity, validation, ownership, private R2 photos and account history', async () => {
  const location = await releasedLocation()

  const anonymous = await serverFunction(
    'submitPhoto',
    undefined,
    uploadForm(location),
  )
  assert.equal(anonymous.status, 401)
  assert.ok(anonymous.error)
  assert.equal((await serverFunction('getMySubmissions')).status, 401)

  const cookie = await signup()
  const invalidCookie = await signup()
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
      invalidCookie,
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
  assert.equal(uploaded.result.points, 0)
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
  // The root location gate renders before client-side permission is granted.
  assert.ok(html.includes('Location is required'))
  const accountHistory = (await serverFunction('getMySubmissions', cookie))
    .result
  assert.equal(accountHistory[0].locationName, location.name)
  assert.equal(accountHistory[0].status, 'pending')
})

test('authentication runs before validation, including forged and revoked sessions', async () => {
  assert.equal(
    (await serverFunction('submitPhoto', undefined, new FormData())).status,
    401,
  )
  assert.equal(
    (
      await serverFunction(
        'submitPhoto',
        'better-auth.session_token=forged',
        new FormData(),
      )
    ).status,
    401,
  )
  const cookie = await signup()
  const signout = await fetch(`${origin}/api/auth/sign-out`, {
    method: 'POST',
    headers: {
      Origin: origin,
      Cookie: cookie,
      'Content-Type': 'application/json',
    },
    body: '{}',
  })
  assert.equal(signout.status, 200)
  assert.equal(
    (await serverFunction('submitPhoto', cookie, new FormData())).status,
    401,
  )
})

test('parallel upload requests share the per-user limit and blocked attempts write no submissions', async () => {
  const location = await releasedLocation()
  const cookie = await signup()
  const responses = await Promise.all(
    Array.from({ length: 8 }, () =>
      serverFunction('submitPhoto', cookie, uploadForm(location)),
    ),
  )
  assert.equal(
    responses.filter((response) => response.status === 200).length,
    5,
  )
  const blocked = responses.filter((response) => response.status === 429)
  assert.equal(blocked.length, 3)
  for (const response of blocked) {
    assert.match(response.error.message, /Upload limit reached/)
    assert.match(response.error.message, /Try again in (?:[1-9]|10) minute/)
  }
  const invalid = await serverFunction('submitPhoto', cookie, new FormData())
  assert.equal(invalid.status, 429)
  assert.equal(
    (await serverFunction('getMySubmissions', cookie)).result.length,
    5,
  )
  const otherCookie = await signup()
  assert.equal(
    (await serverFunction('submitPhoto', otherCookie, uploadForm(location)))
      .status,
    200,
  )
})

test('failed upload attempts also exhaust the limit', async () => {
  const location = await releasedLocation()
  const cookie = await signup()
  for (let i = 0; i < 5; i++) {
    const invalid = await serverFunction('submitPhoto', cookie, new FormData())
    assert.match(invalid.error.message, /Missing locationId/)
  }
  assert.equal(
    (await serverFunction('submitPhoto', cookie, uploadForm(location))).status,
    429,
  )
  assert.deepEqual(
    (await serverFunction('getMySubmissions', cookie)).result,
    [],
  )
})

// Review tooling is separate; update only the isolated local test database.
function reviewSubmission(id, status, locationId) {
  assert.match(id, /^[a-f0-9-]{36}$/)
  assert.ok(['accepted', 'rejected'].includes(status))
  assert.ok(locationId === undefined || Number.isSafeInteger(locationId))
  testSql(
    `UPDATE submissions SET status = '${status}'${locationId === undefined ? '' : `, location_id = ${locationId}`} WHERE id = '${id}'`,
  )
}

function testSql(command) {
  execFileSync(
    'npx',
    [
      'wrangler',
      'd1',
      'execute',
      'DB',
      '--local',
      '--config',
      'tests/wrangler.jsonc',
      '--persist-to',
      '.wrangler/submissions-test',
      '--command',
      command,
    ],
    { cwd: new URL('..', import.meta.url), stdio: 'pipe' },
  )
}

test('markers follow the current user’s statuses and allow repeated rejected submissions', async () => {
  const location = await releasedLocation()
  const cookie = await signup()
  const otherCookie = await signup()
  const visible = async (owner) =>
    (await mapLocations(owner)).some((row) => row.id === location.id)
  assert.equal(await visible(cookie), true)

  for (let i = 0; i < 2; i++) {
    const upload = await serverFunction(
      'submitPhoto',
      cookie,
      uploadForm(location),
    )
    assert.equal(upload.result.status, 'pending')
    assert.equal(await visible(cookie), false)
    assert.equal(await visible(otherCookie), true)
    assert.equal(await visible(), true)
    reviewSubmission(upload.result.id, 'rejected')
    assert.equal(await visible(cookie), true)
  }
  let history = (await serverFunction('getMySubmissions', cookie)).result
  assert.equal(history.length, 2)
  assert.ok(history.every((row) => row.status === 'rejected'))

  const upload = await serverFunction(
    'submitPhoto',
    cookie,
    uploadForm(location),
  )
  assert.equal(await visible(cookie), false)
  reviewSubmission(upload.result.id, 'accepted')
  assert.equal(await visible(cookie), false)
  // An additional decline must not override an accepted submission.
  const retry = await serverFunction(
    'submitPhoto',
    cookie,
    uploadForm(location),
  )
  reviewSubmission(retry.result.id, 'rejected')
  assert.equal(await visible(cookie), false)
  history = (await serverFunction('getMySubmissions', cookie)).result
  assert.equal(history.filter((row) => row.status === 'rejected').length, 3)
  assert.equal(history.filter((row) => row.status === 'accepted').length, 1)
})

test('a trip resumes, stays open after failed uploads, and ends after a successful upload', async () => {
  const location = await releasedLocation()
  const cookie = await signup()
  const other = await signup()
  const tripFn = (name, owner = cookie, data, method) =>
    serverFunction(name, owner, data, 'trips', method)
  const position = {
    locationId: location.id,
    latitude: location.latitude - 0.01,
    longitude: location.longitude,
    accuracy: 5,
  }
  const started = await tripFn('startTrip', cookie, position)
  assert.equal(started.status, 200)
  const tripId = started.result.id
  assert.match(tripId, /^[a-f0-9-]{36}$/)
  // Simulate enough travel time to arrive at walking pace.
  testSql(
    `UPDATE trips SET created_at = created_at - 600000 WHERE id = '${tripId}'`,
  )
  assert.equal((await tripFn('getActiveTrip')).result.id, tripId)
  assert.equal((await tripFn('startTrip', cookie, position)).result.id, tripId)

  assert.equal((await tripFn('endTrip', '', undefined, 'POST')).status, 401)
  await tripFn('endTrip', other, undefined, 'POST')
  assert.equal((await tripFn('getActiveTrip')).result.id, tripId)
  const failed = await serverFunction(
    'submitPhoto',
    cookie,
    uploadForm(location, { tripId }, new Uint8Array([1, 2, 3])),
  )
  assert.ok(failed.error)
  assert.equal((await tripFn('getActiveTrip')).result.id, tripId)
  const upload = await serverFunction(
    'submitPhoto',
    cookie,
    uploadForm(location, { tripId }),
  )
  assert.equal(upload.status, 200)
  assert.ok(upload.result.points > 0)
  assert.equal((await tripFn('getActiveTrip')).result, null)
  assert.equal(
    (await serverFunction('getMySubmissions', cookie)).result[0].tripId,
    tripId,
  )
  reviewSubmission(upload.result.id, 'accepted')
  assert.equal((await tripFn('getMyPoints')).result, upload.result.points)
  assert.equal((await tripFn('endTrip', cookie, undefined, 'POST')).status, 200)
  assert.ok(
    (await tripFn('recordTripPosition', cookie, { ...position, tripId })).error,
  )
  const restarted = await tripFn('startTrip', cookie, position)
  assert.equal(restarted.status, 200)
  assert.notEqual(restarted.result.id, tripId)
  assert.equal(restarted.result.distance_meters, 0)
  // Canceling still needs only the session, with no location payload.
  assert.equal((await tripFn('endTrip', cookie, undefined, 'POST')).status, 200)
  assert.equal((await tripFn('getActiveTrip')).result, null)
})

test('the starting quote survives a detour and is awarded only after acceptance', async () => {
  const location = await releasedLocation()
  const cookie = await signup()
  const other = await signup()
  const tripFn = (name, owner = cookie, data, method) =>
    serverFunction(name, owner, data, 'trips', method)
  assert.equal((await tripFn('getMyPoints', '')).status, 401)
  assert.equal((await tripFn('getMyPoints')).result, 0)
  const started = await tripFn('startTrip', cookie, {
    locationId: location.id,
    latitude: location.latitude - 0.01,
    longitude: location.longitude,
    accuracy: 5,
  })
  assert.equal(started.status, 200)
  assert.ok(started.result?.id, JSON.stringify(started))
  const tripId = started.result.id
  assert.match(tripId, /^[a-f0-9-]{36}$/)
  // Simulate enough travel time to arrive at walking pace.
  testSql(
    `UPDATE trips SET created_at = created_at - 600000 WHERE id = '${tripId}'`,
  )
  const fix = {
    tripId,
    latitude: location.latitude - 0.02,
    longitude: location.longitude,
    accuracy: 5,
  }
  const foreignFix = await tripFn('recordTripPosition', other, fix)
  assert.ok(foreignFix.error)
  assert.equal((await tripFn('recordTripPosition', cookie, fix)).status, 200)
  const preview = await tripFn(
    'getSubmissionReward',
    cookie,
    { tripId, locationId: location.id },
    'GET',
  )
  assert.equal(preview.result.points, 69)
  assert.equal(started.result.quote.points, 69)
  assert.ok(
    (
      await tripFn(
        'getSubmissionReward',
        other,
        { tripId, locationId: location.id },
        'GET',
      )
    ).error,
  )
  const foreignUpload = await serverFunction(
    'submitPhoto',
    other,
    uploadForm(location, { tripId }),
  )
  assert.match(foreignUpload.error.message, /Start a trip/)
  const upload = await serverFunction(
    'submitPhoto',
    cookie,
    uploadForm(location, { tripId }),
  )
  assert.equal(upload.status, 200, JSON.stringify(upload))
  assert.ok(upload.result?.id, upload.error?.stack ?? JSON.stringify(upload))
  assert.equal(upload.result.points, 69)
  assert.equal(upload.result.alreadyEarned, false)
  const pendingAccount = await (
    await fetch(`${origin}/account`, { headers: { Cookie: cookie } })
  ).text()
  assert.ok(pendingAccount.includes('Location is required'))
  const pendingHistory = (await serverFunction('getMySubmissions', cookie))
    .result
  assert.equal(pendingHistory[0].tripId, tripId)
  assert.equal(pendingHistory[0].points, 69)
  assert.equal(pendingHistory[0].status, 'pending')
  assert.equal((await tripFn('getMyPoints')).result, 0)
  reviewSubmission(upload.result.id, 'accepted')
  assert.equal((await tripFn('getMyPoints')).result, 69)
  assert.equal((await tripFn('getMyPoints', other)).result, 0)
  const nextTrip = await tripFn('startTrip', cookie, {
    locationId: location.id,
    latitude: location.latitude - 0.01,
    longitude: location.longitude,
    accuracy: 5,
  })
  assert.notEqual(nextTrip.result.id, tripId)
  testSql(
    `UPDATE trips SET created_at = created_at - 600000 WHERE id = '${nextTrip.result.id}'`,
  )
  const duplicate = await serverFunction(
    'submitPhoto',
    cookie,
    uploadForm(location, { tripId: nextTrip.result.id }),
  )
  assert.equal(duplicate.result.points, 0)
  assert.equal(duplicate.result.alreadyEarned, true)
  reviewSubmission(duplicate.result.id, 'accepted')
  assert.equal((await tripFn('getMyPoints')).result, 69)
  assert.equal((await tripFn('endTrip', cookie, undefined, 'POST')).status, 200)
  assert.equal((await tripFn('getActiveTrip')).result, null)
  assert.equal((await tripFn('getMyPoints')).result, 69)
  const account = await (
    await fetch(`${origin}/account`, { headers: { Cookie: cookie } })
  ).text()
  assert.ok(account.includes('Location is required'))
  const acceptedHistory = (await serverFunction('getMySubmissions', cookie))
    .result
  assert.equal(acceptedHistory.length, 2)
  assert.ok(
    acceptedHistory.every(
      (row) => row.points === 69 && row.status === 'accepted',
    ),
  )
  const leaderboard = await serverFunction(
    'getLeaderboard',
    '',
    undefined,
    'users',
  )
  assert.equal(leaderboard.status, 200)
  assert.ok(leaderboard.result.length <= 10)
  for (const row of leaderboard.result) {
    assert.deepEqual(Object.keys(row).sort(), ['id', 'name', 'points'])
  }
  const session = await (
    await fetch(`${origin}/api/auth/get-session`, {
      headers: { Cookie: cookie },
    })
  ).json()
  const userId = session.user.id
  const profile = await serverFunction(
    'getPublicProfile',
    '',
    userId,
    'users',
    'GET',
  )
  assert.equal(profile.status, 200)
  assert.deepEqual(Object.keys(profile.result).sort(), ['id', 'name', 'points'])
  assert.equal(profile.result.points, 69)
  const publicPage = await fetch(`${origin}/users/${userId}`)
  assert.equal(publicPage.status, 200)
  assert.ok((await publicPage.text()).includes('Location is required'))
  const leaderboardPage = await (await fetch(`${origin}/leaderboard`)).text()
  assert.ok(leaderboardPage.includes('Location is required'))
  assert.equal((await fetch(`${origin}/users/missing-user`)).status, 404)
})

test('public gallery serves only accepted photos and removes access after rejection', async () => {
  const location = await releasedLocation()
  const cookie = await signup()
  const upload = await serverFunction(
    'submitPhoto',
    cookie,
    uploadForm(location),
  )
  const id = upload.result.id
  const photoUrl = `${origin}/api/gallery/${id}/photo`
  const gallery = async () => {
    const response = await serverFunction(
      'getAcceptedImages',
      undefined,
      1,
      'gallery',
      'GET',
    )
    assert.equal(response.status, 200)
    assert.ok(response.result, JSON.stringify(response))
    return response.result
  }
  assert.equal((await fetch(photoUrl)).status, 404)
  assert.ok(!(await gallery()).images.some((image) => image.id === id))
  reviewSubmission(id, 'accepted')
  const images = (await gallery()).images
  const image = images.find((row) => row.id === id)
  assert.ok(image)
  assert.deepEqual(Object.keys(image).sort(), [
    'createdAt',
    'id',
    'locationName',
  ])
  const photo = await fetch(photoUrl)
  assert.equal(photo.status, 200)
  assert.equal(photo.headers.get('cache-control'), 'no-store')
  assert.equal(photo.headers.get('content-type'), 'image/png')
  assert.deepEqual(Buffer.from(await photo.arrayBuffer()), photoBytes)
  const page = await fetch(`${origin}/gallery`)
  assert.equal(page.status, 200)
  assert.ok((await page.text()).includes('Location is required'))
  reviewSubmission(id, 'accepted', 100001)
  assert.equal((await fetch(photoUrl)).status, 404)
  assert.ok(!(await gallery()).images.some((row) => row.id === id))
  reviewSubmission(id, 'rejected', location.id)
  assert.equal((await fetch(photoUrl)).status, 404)
  assert.ok(!(await gallery()).images.some((row) => row.id === id))
  assert.equal((await fetch(`${origin}/api/gallery/missing/photo`)).status, 404)
  const emptyPage = await serverFunction(
    'getAcceptedImages',
    undefined,
    1000000,
    'gallery',
    'GET',
  )
  assert.deepEqual(emptyPage.result, { images: [], hasNextPage: false })
  const invalid = await serverFunction(
    'getAcceptedImages',
    undefined,
    -1,
    'gallery',
    'GET',
  )
  assert.ok(invalid.error)
})

test('one submission stores and serves several photos', async () => {
  const cookie = await signup()
  const location = await releasedLocation()
  const form = uploadForm(location)
  const webp = Buffer.from('RIFF\0\0\0\0WEBPVP8 ', 'binary')
  form.append('photo', new File([webp], 'second.webp', { type: 'image/webp' }))
  const uploaded = await serverFunction('submitPhoto', cookie, form)
  assert.equal(uploaded.status, 200, JSON.stringify(uploaded.error))
  const base = `${origin}/api/submissions/${uploaded.result.id}/photo`
  const get = (n) => fetch(`${base}?n=${n}`, { headers: { Cookie: cookie } })
  const first = await get(0)
  assert.equal(first.headers.get('content-type'), 'image/png')
  assert.deepEqual(Buffer.from(await first.arrayBuffer()), photoBytes)
  const second = await get(1)
  assert.equal(second.headers.get('content-type'), 'image/webp')
  assert.deepEqual(Buffer.from(await second.arrayBuffer()), webp)
  for (const n of [2, -1, 'x']) assert.equal((await get(n)).status, 404)
})
