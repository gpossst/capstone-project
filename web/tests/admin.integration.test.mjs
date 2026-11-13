import assert from 'node:assert/strict'
import { randomInt, randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { test } from 'node:test'
import { fromCrossJSON, toJSONAsync } from 'seroval'
import { createDefaultSerovalPlugins } from '@tanstack/router-core/ssr/client'
import { fileURLToPath } from 'node:url'

const origin = process.env.SUBMISSIONS_TEST_ORIGIN ?? 'http://localhost:3001'
assert.ok(['localhost', '127.0.0.1'].includes(new URL(origin).hostname))
const plugins = createDefaultSerovalPlugins()
function sql(command) {
  const wranglerPath = fileURLToPath(
    new URL('../node_modules/wrangler/bin/wrangler.js', import.meta.url),
  )

  execFileSync(
    process.execPath,
    [
      wranglerPath,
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
    {
      cwd: new URL('..', import.meta.url),
      stdio: 'pipe',
    },
  )
}
async function signup({ asAdmin = false } = {}) {
  const response = await fetch(`${origin}/api/auth/sign-up/email`, {
    method: 'POST',
    headers: {
      Origin: origin,
      'Content-Type': 'application/json',
      'cf-connecting-ip': `198.18.${randomInt(256)}.${randomInt(1, 255)}`,
    },
    body: JSON.stringify({
      name: `admin_${randomUUID().slice(0, 8)}`,
      email: `admin-${randomUUID()}@example.com`,
      password: 'Testing-passphrase-123!',
    }),
  })
  assert.equal(response.status, 200, await response.clone().text())
  const body = await response.json()
  assert.match(body.user.id, /^[a-zA-Z0-9-]+$/)
  // Test-only administrator setup.
  // Real users must never be able to choose their role during signup.
  if (asAdmin) {
    sql(`UPDATE user SET role = 'admin' WHERE id = '${body.user.id}'`)
  }
  return {
    id: body.user.id,
    cookie: response.headers
      .getSetCookie()
      .map((cookie) => cookie.split(';')[0])
      .join('; '),
  }
}
async function rpc(name, cookie, data, moduleName = 'submission-review') {
  const module = await (
    await fetch(`${origin}/src/lib/${moduleName}.functions.ts`)
  ).text()
  const id = module.match(
    new RegExp(`${name}[\\s\\S]*?createClientRpc\\("([^"\\n]+)`),
  )?.[1]
  assert.ok(id, `Missing RPC ${name}`)
  const post =
    data !== undefined &&
    !['getPublicProfile', 'getSocialProfile'].includes(name)
  const query =
    !post && data !== undefined
      ? `?payload=${encodeURIComponent(JSON.stringify(await toJSONAsync({ data }, { plugins })))}`
      : ''
  const response = await fetch(`${origin}/_serverFn/${id}${query}`, {
    method: post ? 'POST' : 'GET',
    headers: {
      Origin: origin,
      'x-tsr-serverFn': 'true',
      Accept: 'application/json',
      ...(cookie ? { Cookie: cookie } : {}),
      ...(post && !(data instanceof FormData)
        ? { 'Content-Type': 'application/json' }
        : {}),
    },
    ...(post
      ? {
          body:
            data instanceof FormData
              ? data
              : JSON.stringify(await toJSONAsync({ data }, { plugins })),
        }
      : {}),
  })
  return {
    status: response.status,
    ...fromCrossJSON(await response.json(), { plugins }),
  }
}
const values = {
  name: 'Integration location',
  description: 'Photo target',
  address: 'Test address',
  type: 'landmark',
  compensation: 'points',
  latitude: 37.2296,
  longitude: -80.4139,
  releaseDate: '2020-01-01T12:00:00Z',
}

function createLocation() {
  const id = randomInt(1_000_000, 2_000_000_000)
  sql(`INSERT INTO locations (id, name, latitude, longitude, release_date, created_at, updated_at)
    VALUES (${id}, 'Review fixture', ${values.latitude}, ${values.longitude}, 0, 0, 0)`)
  return id
}

test('submission review shows payment details and points without duplicate awards', async () => {
  const admin = await signup({ asAdmin: true })
  const owner = await signup()
  const locationId = createLocation()
  const ids = Array.from({ length: 4 }, () => randomUUID())
  try {
    sql(`UPDATE locations SET compensation = 'money' WHERE id = ${locationId};
      UPDATE user SET venmo_username = 'hokie_bird' WHERE id = '${owner.id}'`)
    for (const id of ids) {
      sql(`INSERT INTO submissions
        (id, user_id, location_id, latitude, longitude, accuracy, photo_key, photo_type, created_at, updated_at, route_distance_meters)
        VALUES ('${id}', '${owner.id}', ${locationId}, 37.2296, -80.4139, 5, '${id}', 'image/png', 0, 0, 1609.344)`)
    }
    const rows = async () => {
      const response = await rpc('getAdminData', admin.cookie)
      assert.equal(response.status, 200)
      return response.result.submissions.filter((row) => ids.includes(row.id))
    }
    for (const row of await rows()) {
      assert.equal(row.compensation, 'money')
      assert.equal(row.moneyWinnerId, null)
      assert.equal(row.venmoUsername, 'hokie_bird')
      assert.equal(row.points, 100)
      assert.equal(row.awardedPoints, null)
    }
    const tripId = randomUUID()
    sql(`INSERT INTO trips (id, user_id, latitude, longitude, created_at)
      VALUES ('${tripId}', '${owner.id}', 37.2296, -80.4139, 0);
      UPDATE submissions SET trip_id = '${tripId}' WHERE id = '${ids[3]}'`)
    assert.equal((await rows()).find((row) => row.id === ids[3]).points, 0)
    sql(`INSERT INTO trip_locations (trip_id, location_id, distance_meters, cumulative_meters, points)
      VALUES ('${tripId}', ${locationId}, 500, 500, 27)`)
    assert.equal((await rows()).find((row) => row.id === ids[3]).points, 27)
    sql(`UPDATE user SET venmo_username = NULL WHERE id = '${owner.id}'`)
    for (const row of await rows()) assert.equal(row.venmoUsername, null)
    const review = async (id, status) => {
      const response = await rpc('reviewSubmission', admin.cookie, {
        id,
        status,
        reviewNote: '',
      })
      assert.ok(response.result?.id, response.error?.message)
    }
    await review(ids[0], 'rejected')
    for (const row of await rows()) assert.equal(row.awardedPoints, null)
    await review(ids[1], 'accepted')
    for (const row of await rows()) assert.equal(row.awardedPoints, 100)
    // Ensure later acceptance wins neither by submission time nor ID ordering.
    sql(`UPDATE submissions SET updated_at = 1 WHERE id = '${ids[1]}'`)
    await review(ids[2], 'accepted')
    for (const row of await rows()) {
      assert.equal(row.moneyWinnerId, ids[1])
      assert.equal(row.awardedPoints, 100)
    }
    sql(`UPDATE locations SET compensation = 'points' WHERE id = ${locationId}`)
    for (const row of await rows()) assert.equal(row.compensation, 'points')
    assert.equal((await rpc('getAdminData', owner.cookie)).status, 403)
    assert.equal((await rpc('getAdminData')).status, 401)
  } finally {
    sql(`DELETE FROM user WHERE id IN ('${owner.id}', '${admin.id}');
      DELETE FROM locations WHERE id = ${locationId}`)
  }
})

test('admin authorization, private photos and review decisions', async () => {
  const owner = await signup()
  const admin = await signup({ asAdmin: true })
  assert.equal(
    (await rpc('getMySubmissions', undefined, undefined, 'submissions')).status,
    401,
  )
  assert.deepEqual(
    (await rpc('getMySubmissions', owner.cookie, undefined, 'submissions'))
      .result,
    [],
  )
  assert.equal(
    (await rpc('getAdminAccess', owner.cookie)).result,
    false,
    'signup cannot grant an admin role',
  )

  assert.equal(
    (await rpc('getAdminAccess', admin.cookie)).result,
    true,
    'test administrator should have admin access',
  )
  for (const [name, data] of [['getAdminData'], ['reviewSubmission', {}]]) {
    assert.equal((await rpc(name, undefined, data)).status, 401, name)
    assert.equal((await rpc(name, owner.cookie, data)).status, 403, name)
  }

  for (const [moduleName, name, data] of [
    ['admin', 'getAdminDashboard'],
    ['admin.locations', 'getAdminLocations'],
    ['admin.locations', 'createAdminLocation', values],
    ['admin.locations', 'updateAdminLocation', { ...values, id: 1 }],
    ['admin.locations', 'deleteAdminLocation', { id: 1 }],
  ]) {
    assert.equal(
      (await rpc(name, undefined, data, moduleName)).status,
      401,
      name,
    )
    assert.equal(
      (await rpc(name, owner.cookie, data, moduleName)).status,
      403,
      name,
    )
  }
  const anonymousPage = await fetch(`${origin}/admin/submissions`, {
    redirect: 'manual',
  })
  assert.equal(anonymousPage.status, 307)
  assert.match(anonymousPage.headers.get('location'), /login/)
  sql(`UPDATE user SET role = 'admin' WHERE id = '${admin.id}'`)
  assert.equal((await rpc('getAdminAccess', admin.cookie)).result, true)
  const id = createLocation()
  const bytes = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1cAAAAASUVORK5CYII=',
    'base64',
  )
  const upload = async () => {
    const form = new FormData()
    for (const [key, value] of Object.entries({
      locationId: id,
      latitude: values.latitude,
      longitude: values.longitude,
      accuracy: 5,
    }))
      form.set(key, String(value))
    form.set('photo', new File([bytes], 'test.png', { type: 'image/png' }))
    const result = await rpc('submitPhoto', owner.cookie, form, 'submissions')
    assert.equal(result.status, 200)
    return result.result.id
  }
  const submissionId = await upload()
  const photo = `/api/submissions/${submissionId}/photo`
  assert.equal(
    (await fetch(`${origin}${photo}`, { headers: { Cookie: admin.cookie } }))
      .status,
    200,
  )
  const decision = {
    id: submissionId,
    status: 'rejected',
    reviewNote: 'Please include the landmark.',
  }
  assert.equal(
    (await rpc('reviewSubmission', admin.cookie, decision)).status,
    200,
  )
  assert.ok(
    (
      await rpc('reviewSubmission', admin.cookie, {
        ...decision,
        status: 'accepted',
      })
    ).error,
    'stale review cannot overwrite another decision',
  )
  const history = (
    await rpc('getMySubmissions', owner.cookie, undefined, 'submissions')
  ).result
  assert.equal(
    history.find((row) => row.id === submissionId).reviewNote,
    decision.reviewNote,
  )
  assert.equal(
    history.find((row) => row.id === submissionId).status,
    'rejected',
  )
  const accepted = await upload()
  assert.equal(
    (
      await rpc('reviewSubmission', admin.cookie, {
        id: accepted,
        status: 'accepted',
        reviewNote: '',
      })
    ).status,
    200,
  )
  const dashboard = (await rpc('getAdminData', admin.cookie)).result
  const notifications = (
    await rpc('getMySubmissions', owner.cookie, undefined, 'submissions')
  ).result
  assert.equal(
    notifications.find((row) => row.id === submissionId).status,
    'rejected',
  )
  assert.equal(
    notifications.find((row) => row.id === submissionId).reviewNote,
    decision.reviewNote,
  )
  assert.equal(
    notifications.find((row) => row.id === accepted).status,
    'accepted',
  )
  assert.deepEqual(
    (await rpc('getMySubmissions', admin.cookie, undefined, 'submissions'))
      .result,
    [],
  )
  const notificationPage = await fetch(`${origin}/notifications`, {
    headers: { Cookie: owner.cookie },
  })
  assert.equal(notificationPage.status, 200)
  assert.match(await notificationPage.text(), /Please include the landmark/)
  assert.equal(
    dashboard.submissions.find((row) => row.id === accepted).status,
    'accepted',
  )
  const page = await fetch(`${origin}/admin/submissions`, {
    headers: { Cookie: admin.cookie },
  })
  assert.equal(page.status, 200)
  assert.match(await page.text(), /Submission review/)
  sql(`UPDATE user SET role = 'user' WHERE id = '${admin.id}'`)
  assert.equal(
    (await rpc('getAdminData', admin.cookie)).status,
    403,
    'revocation applies to existing session',
  )
  assert.equal(
    (await fetch(`${origin}${photo}`, { headers: { Cookie: admin.cookie } }))
      .status,
    404,
  )
})

test('admin-created locations integrate with route scoring, review and public photos', async () => {
  const owner = await signup()
  const other = await signup()
  const admin = await signup({ asAdmin: true })
  const location = (
    await rpc('createAdminLocation', admin.cookie, values, 'admin.locations')
  ).result
  assert.ok(location?.id)
  assert.ok(
    (await rpc('getLocations', undefined, undefined, 'locations')).result.some(
      (row) => row.id === location.id,
    ),
  )
  assert.equal(
    (await rpc('startRoute', undefined, location.id, 'routing')).status,
    401,
  )
  const started = (
    await rpc('startRoute', owner.cookie, location.id, 'routing')
  ).result
  assert.ok(started?.id)
  assert.ok(
    (
      await rpc(
        'deleteAdminLocation',
        admin.cookie,
        { id: location.id },
        'admin.locations',
      )
    ).error,
    'a location with route history cannot be deleted',
  )

  assert.match(
    (
      await rpc(
        'stopRoute',
        other.cookie,
        { id: started.id, fixes: [] },
        'routing',
      )
    ).error.message,
    /unavailable/,
  )
  assert.match(
    (
      await rpc(
        'stopRoute',
        owner.cookie,
        {
          id: started.id,
          fixes: [{ latitude: 0, longitude: 0, accuracy: 1, timestamp: 0 }],
        },
        'routing',
      )
    ).error.message,
    /within a route/,
  )
  // Advance the fixture's start without waiting for physical travel in the test.
  const now = Date.now()
  sql(
    `UPDATE route_sessions SET started_at = ${now - 30000} WHERE id = '${started.id}'`,
  )
  const stopped = await rpc(
    'stopRoute',
    owner.cookie,
    {
      id: started.id,
      fixes: [
        {
          latitude: values.latitude,
          longitude: values.longitude,
          accuracy: 1,
          timestamp: now - 20000,
        },
        {
          latitude: values.latitude + 0.001,
          longitude: values.longitude,
          accuracy: 1,
          timestamp: now - 10000,
        },
      ],
    },
    'routing',
  )
  assert.ok(
    stopped.result?.distanceMeters > 111 && stopped.result.distanceMeters < 112,
  )
  assert.equal(
    (
      await rpc(
        'stopRoute',
        owner.cookie,
        { id: started.id, fixes: [] },
        'routing',
      )
    ).result.distanceMeters,
    stopped.result.distanceMeters,
  )
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1cAAAAASUVORK5CYII=',
    'base64',
  )
  function photo(routeId) {
    const form = new FormData()
    for (const [key, value] of Object.entries({
      locationId: location.id,
      latitude: values.latitude,
      longitude: values.longitude,
      accuracy: 1,
      routeId,
    }))
      form.set(key, String(value))
    form.set('photo', new File([png], 'photo.png', { type: 'image/png' }))
    return form
  }
  assert.match(
    (await rpc('submitPhoto', other.cookie, photo(started.id), 'submissions'))
      .error.message,
    /Stop routing/,
  )
  const active = (await rpc('startRoute', owner.cookie, location.id, 'routing'))
    .result
  assert.match(
    (await rpc('submitPhoto', owner.cookie, photo(active.id), 'submissions'))
      .error.message,
    /Stop routing/,
  )
  const submitted = await rpc(
    'submitPhoto',
    owner.cookie,
    photo(started.id),
    'submissions',
  )
  assert.ok(submitted.result?.id)
  const before = (
    await rpc('getLeaderboard', owner.cookie, undefined, 'leaderboard')
  ).result
  assert.equal(before.me.points, 0)
  const reviewed = await rpc('reviewSubmission', admin.cookie, {
    id: submitted.result.id,
    status: 'accepted',
    reviewNote: '',
  })
  assert.ok(reviewed.result?.id)
  const after = (
    await rpc('getLeaderboard', owner.cookie, undefined, 'leaderboard')
  ).result
  assert.equal(
    after.me.points,
    Math.floor(stopped.result.distanceMeters / 16.09344),
  )

  const score = Math.floor(stopped.result.distanceMeters / 16.09344)
  assert.equal(
    (await rpc('getMyPoints', owner.cookie, undefined, 'trips')).result,
    score,
  )
  assert.equal(
    (await rpc('getPublicProfile', undefined, owner.id, 'users')).result
      ?.points,
    score,
  )
  assert.equal(
    (await rpc('getSocialProfile', undefined, owner.id, 'social')).result
      ?.points,
    score,
  )
  assert.equal(
    (await rpc('getMyPoints', owner.cookie, undefined, 'trips')).result,
    score,
  )
  assert.equal(
    (await fetch(`${origin}/api/gallery/${submitted.result.id}/photo`)).status,
    200,
  )
  assert.ok(
    (
      await rpc(
        'deleteAdminLocation',
        admin.cookie,
        { id: location.id },
        'admin.locations',
      )
    ).error,
  )
  await rpc(
    'updateAdminLocation',
    admin.cookie,
    { ...values, id: location.id, releaseDate: '2099-01-01T00:00:00Z' },
    'admin.locations',
  )
  assert.equal(
    (await fetch(`${origin}/api/gallery/${submitted.result.id}/photo`)).status,
    404,
  )
  assert.ok(
    !(await rpc('getLocations', undefined, undefined, 'locations')).result.some(
      (row) => row.id === location.id,
    ),
  )
  assert.ok(
    (
      await rpc('getAdminLocations', admin.cookie, undefined, 'admin.locations')
    ).result.some((row) => row.id === location.id),
  )
  const dashboard = await (
    await fetch(`${origin}/admin`, { headers: { Cookie: admin.cookie } })
  ).text()
  assert.ok(dashboard.includes('Location is required'))
  const empty = (
    await rpc('createAdminLocation', admin.cookie, values, 'admin.locations')
  ).result
  assert.equal(
    (
      await rpc(
        'deleteAdminLocation',
        admin.cookie,
        { id: empty.id },
        'admin.locations',
      )
    ).result?.id,
    empty.id,
  )

  sql(
    `DELETE FROM submissions WHERE location_id = ${location.id}; DELETE FROM route_sessions WHERE location_id = ${location.id}`,
  )
  assert.match(
    (
      await rpc(
        'deleteAdminLocation',
        admin.cookie,
        { id: location.id },
        'admin.locations',
      )
    ).error.message,
    /could not be deleted/,
    'the award history alone prevents deletion',
  )
  sql(
    `DELETE FROM user WHERE id IN ('${owner.id}', '${other.id}', '${admin.id}')`,
  )
  sql(`DELETE FROM locations WHERE id = ${location.id}`)
})

test('admin user management protects roles, bans and account deletion', async () => {
  const admin = await signup({ asAdmin: true })
  const target = await signup()
  const manage = (name, cookie, data) => rpc(name, cookie, data, 'admin.users')
  for (const [name, data] of [
    ['getAdminUsers', undefined],
    ['updateAdminUserRole', { userId: admin.id, role: 'user' }],
    ['banAdminUser', { userId: admin.id, reason: 'Test ban' }],
    ['unbanAdminUser', { userId: admin.id }],
    ['deleteAdminUser', { userId: admin.id, confirmEmail: 'test@example.com' }],
  ]) {
    assert.equal((await manage(name, undefined, data)).status, 401, name)
    assert.equal((await manage(name, target.cookie, data)).status, 403, name)
  }
  const users = (await manage('getAdminUsers', admin.cookie)).result
  const account = users.find((row) => row.id === target.id)
  assert.ok(account)
  assert.equal('password' in account, false)
  assert.match(
    (
      await manage('updateAdminUserRole', admin.cookie, {
        userId: admin.id,
        role: 'user',
      })
    ).error.message,
    /own administrator role/,
  )
  assert.match(
    (
      await manage('banAdminUser', admin.cookie, {
        userId: admin.id,
        reason: 'Test ban',
      })
    ).error.message,
    /own account/,
  )
  assert.equal(
    (
      await manage('banAdminUser', admin.cookie, {
        userId: target.id,
        reason: 'Test ban',
      })
    ).result.banned,
    true,
  )
  assert.equal(
    await (
      await fetch(`${origin}/api/auth/get-session`, {
        headers: { Cookie: target.cookie },
      })
    ).json(),
    null,
  )
  assert.equal(
    (
      await manage('unbanAdminUser', admin.cookie, {
        userId: target.id,
      })
    ).result.banned,
    false,
  )
  assert.match(
    (
      await manage('deleteAdminUser', admin.cookie, {
        userId: target.id,
        confirmEmail: 'wrong@example.com',
      })
    ).error.message,
    /blocked/,
  )
  const deleted = await manage('deleteAdminUser', admin.cookie, {
    userId: target.id,
    confirmEmail: account.email,
  })
  assert.ok(
    deleted.result?.deleted,
    deleted.error?.message ?? JSON.stringify(deleted),
  )
  sql(`DELETE FROM user WHERE id = '${admin.id}'`)
})
