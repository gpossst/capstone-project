import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import {
  METERS_PER_POINT,
  estimatePoints,
  getTripReward,
  quoteTripDestination,
  summarizeVisitedLocations,
  POINTS_TOTAL_SQL,
  PUBLIC_USERS_SQL,
  LEADERBOARD_SQL,
  QUOTE_TRIP_LOCATION_SQL,
  recordPosition,
  validateTripPosition,
  validateTripStart,
  validateTripUpdate,
  voidFastTrip,
  MAX_TRIP_SPEED_MPS,
  MAX_QUOTE_METERS,
} from '../src/lib/trips.ts'

function database() {
  const db = new DatabaseSync(':memory:')
  const migrations = new URL('../drizzle/', import.meta.url)
  for (const file of readdirSync(migrations)
    .filter((f) => f.endsWith('.sql'))
    .sort()) {
    db.exec(readFileSync(new URL(file, migrations), 'utf8'))
  }
  db.exec(`INSERT INTO user (id, name, email, created_at, updated_at) VALUES
    ('owner', 'Owner', 'owner@example.com', 0, 0), ('other', 'Other', 'other@example.com', 0, 0);
    INSERT INTO locations (id, name, latitude, longitude, release_date, created_at, updated_at)
      VALUES (1, 'One', 0, 0, 0, 0, 0), (2, 'Two', 0, 0, 0, 0, 0);
    INSERT INTO trips (id, user_id, latitude, longitude, created_at) VALUES ('trip', 'owner', 0, 0, 0);`)
  return db
}

function submission(
  db,
  id,
  tripId,
  locationId = 1,
  status = 'pending',
  userId = 'owner',
) {
  db.prepare(
    `INSERT INTO submissions (id, user_id, location_id, trip_id, status, latitude,
    longitude, accuracy, photo_key, photo_type, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 0, 0, 5, ?, 'image/png', 0, 0)`,
  ).run(id, userId, locationId, tripId, status, id)
}

test('saved destination quotes wait for acceptance and count each trip/location only once', () => {
  const db = database()
  try {
    const total = (userId = 'owner') =>
      db.prepare(POINTS_TOTAL_SQL).get(userId).points
    const snapshot = (locationId) =>
      db
        .prepare(QUOTE_TRIP_LOCATION_SQL)
        .run(
          'trip',
          locationId,
          'owner',
          locationId === 1 ? 1609.344 : 1609.344 * 0.255,
          locationId === 1 ? 100 : 25,
        )
    assert.equal(total(), 0)
    db.prepare('UPDATE trips SET distance_meters = ?').run(1609.344)
    snapshot(1)
    submission(db, 'pending', 'trip')
    assert.equal(total(), 0)
    db.exec("UPDATE submissions SET status = 'rejected'")
    assert.equal(total(), 0)
    submission(db, 'retry', 'trip', 1, 'accepted')
    assert.equal(total(), 100)
    submission(db, 'duplicate', 'trip', 1, 'accepted')
    snapshot(1)
    assert.equal(total(), 100)
    // The second leg is 0.255 miles: 25 whole points, not the cumulative 125.
    db.prepare('UPDATE trips SET distance_meters = ?').run(1609.344 * 1.255)
    snapshot(2)
    submission(db, 'second', 'trip', 2, 'accepted')
    assert.equal(total(), 125)
    assert.equal(total('other'), 0)
    submission(db, 'legacy', null, 2, 'accepted')
    assert.equal(total(), 125)
    // An accepted submission from a different user cannot unlock this leg.
    db.exec("UPDATE submissions SET status = 'rejected' WHERE location_id = 2")
    submission(db, 'other-user', 'trip', 2, 'accepted', 'other')
    assert.equal(total(), 100)
    // Review reversals and repeated reviews never leave a stale counter.
    db.exec(
      "UPDATE submissions SET status = 'rejected' WHERE user_id = 'owner'",
    )
    assert.equal(total(), 0)
    db.exec("UPDATE submissions SET status = 'accepted' WHERE id = 'retry'")
    assert.equal(total(), 100)
    db.exec('UPDATE trips SET ended_at = 123')
    assert.equal(total(), 100)
    db.exec(
      "INSERT INTO trips (id, user_id, latitude, longitude, distance_meters, created_at) VALUES ('second-trip', 'owner', 0, 0, 1609.344, 0)",
    )
    db.prepare(QUOTE_TRIP_LOCATION_SQL).run(
      'second-trip',
      1,
      'owner',
      1609.344,
      100,
    )
    assert.equal(
      total(),
      100,
      'Acceptance on an older trip cannot unlock a new trip',
    )
    submission(db, 'new-trip', 'second-trip', 1, 'accepted')
    assert.equal(total(), 200)
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [])
  } finally {
    db.close()
  }
})

test('quote rounding at hundredth-mile boundaries and ownership', () => {
  for (const [meters, points] of [
    [0, 0],
    [METERS_PER_POINT - 0.001, 0],
    [METERS_PER_POINT, 1],
    [1609.344, 100],
  ]) {
    assert.equal(estimatePoints(meters), points)
    const db = database()
    try {
      db.prepare('UPDATE trips SET distance_meters = ?').run(meters)
      db.prepare(QUOTE_TRIP_LOCATION_SQL).run(
        'trip',
        1,
        'other',
        meters,
        points,
      )
      assert.equal(
        db.prepare('SELECT COUNT(*) AS count FROM trip_locations').get().count,
        0,
      )
      db.prepare(QUOTE_TRIP_LOCATION_SQL).run(
        'trip',
        1,
        'owner',
        meters,
        points,
      )
      assert.equal(
        db.prepare('SELECT points FROM trip_locations').get().points,
        points,
      )
    } finally {
      db.close()
    }
  }
})

test('position validation rejects bad GPS data and requires a trip for tracking', () => {
  for (const input of [
    null,
    {},
    { latitude: 91, longitude: 0, accuracy: 5 },
    { latitude: 0, longitude: 0, accuracy: Infinity },
    { latitude: 0, longitude: 0, accuracy: 101 },
  ]) {
    assert.throws(() => validateTripPosition(input), /GPS fix/)
  }
  assert.throws(
    () => validateTripUpdate({ latitude: 0, longitude: 0, accuracy: 5 }),
    /Invalid trip/,
  )
})

test('GPS records server-calculated mileage, ignores drift, and rejects other users or ended trips', async () => {
  const db = database()
  // D1-compatible adapter keeps the production SQL in the test.
  const d1 = {
    prepare: (sql) => ({
      bind: (...args) => ({
        first: async () => db.prepare(sql).get(...args) ?? null,
      }),
    }),
  }
  try {
    let trip = await recordPosition(
      d1,
      'owner',
      { latitude: 0, longitude: 0.001, accuracy: 5 },
      'trip',
    )
    assert.ok(trip.distance_meters > 111 && trip.distance_meters < 112)
    const meters = trip.distance_meters
    trip = await recordPosition(
      d1,
      'owner',
      { latitude: 0, longitude: 0.00101, accuracy: 5 },
      'trip',
    )
    assert.equal(trip.distance_meters, meters)
    await assert.rejects(
      recordPosition(
        d1,
        'other',
        { latitude: 0, longitude: 0.002, accuracy: 5 },
        'trip',
      ),
      /Start a trip/,
    )
    db.exec('UPDATE trips SET ended_at = 1')
    await assert.rejects(
      recordPosition(
        d1,
        'owner',
        { latitude: 0, longitude: 0.002, accuracy: 5 },
        'trip',
      ),
      /Start a trip/,
    )
  } finally {
    db.close()
  }
})

test('starting quotes are immutable through detours, retries, uploads, and review', async () => {
  const db = database()
  const d1 = {
    prepare: (sql) => ({
      bind: (...args) => ({
        first: async () => db.prepare(sql).get(...args) ?? null,
        run: async () => db.prepare(sql).run(...args),
      }),
    }),
  }
  const origin = { latitude: 0, longitude: 0.01, accuracy: 500, locationId: 1 }
  try {
    const quote = await quoteTripDestination(d1, 'owner', 'trip', origin)
    assert.equal(quote.points, 69)
    assert.equal(quote.quoted, true)
    db.exec('UPDATE trips SET distance_meters = 999999, latitude = 1')
    assert.deepEqual(await getTripReward(d1, 'owner', 'trip', 1), quote)
    assert.deepEqual(
      await quoteTripDestination(d1, 'owner', 'trip', {
        ...origin,
        longitude: 1,
      }),
      quote,
    )
    const unquoted = await getTripReward(d1, 'owner', 'trip', 2)
    assert.equal(unquoted.points, 0)
    assert.equal(unquoted.quoted, false)
    submission(db, 'pending', 'trip')
    assert.equal(db.prepare(POINTS_TOTAL_SQL).get('owner').points, 0)
    db.exec("UPDATE submissions SET status = 'rejected'")
    assert.equal((await getTripReward(d1, 'owner', 'trip', 1)).points, 69)
    submission(db, 'accepted', 'trip')
    db.exec("UPDATE submissions SET status = 'accepted' WHERE id = 'accepted'")
    submission(db, 'duplicate', 'trip', 1, 'accepted')
    assert.equal(db.prepare(POINTS_TOTAL_SQL).get('owner').points, 69)
    assert.equal((await getTripReward(d1, 'owner', 'trip', 1)).points, 0)
    await assert.rejects(
      quoteTripDestination(d1, 'other', 'trip', origin),
      /unavailable/,
    )
    db.exec('UPDATE locations SET release_date = 4102444800000 WHERE id = 2')
    await assert.rejects(
      quoteTripDestination(d1, 'owner', 'trip', { ...origin, locationId: 2 }),
      /unavailable/,
    )
    await assert.rejects(
      quoteTripDestination(d1, 'owner', 'trip', { ...origin, locationId: 99 }),
      /unavailable/,
    )
    db.exec('UPDATE locations SET release_date = 0')
    submission(db, 'unquoted-accepted', 'trip', 2, 'accepted')
    await assert.rejects(
      quoteTripDestination(d1, 'owner', 'trip', { ...origin, locationId: 2 }),
      /unavailable/,
    )
    assert.equal(db.prepare(POINTS_TOTAL_SQL).get('owner').points, 69)
    db.exec('UPDATE trips SET ended_at = 1')
    await assert.rejects(
      quoteTripDestination(d1, 'owner', 'trip', { ...origin, locationId: 2 }),
      /unavailable/,
    )
  } finally {
    db.close()
  }
})

test('a location pays once ever, even on a later trip with a larger quote', async () => {
  const db = database()
  const d1 = {
    prepare: (sql) => ({
      bind: (...args) => ({
        first: async () => db.prepare(sql).get(...args) ?? null,
        run: async () => db.prepare(sql).run(...args),
      }),
    }),
  }
  const start = { latitude: 0, longitude: 0.01, accuracy: 10, locationId: 1 }
  const awarded = () =>
    db.prepare('SELECT SUM(points) AS points FROM point_awards').get().points
  try {
    await quoteTripDestination(d1, 'owner', 'trip', start)
    submission(db, 'first', 'trip')
    db.exec("UPDATE submissions SET status = 'accepted' WHERE id = 'first'")
    assert.equal(awarded(), 69)
    db.exec(`UPDATE trips SET ended_at = 1;
      INSERT INTO trips (id, user_id, latitude, longitude, created_at)
      VALUES ('later', 'owner', 0, 0, 1)`)
    const later = await quoteTripDestination(d1, 'owner', 'later', {
      ...start,
      longitude: 0.02,
    })
    assert.equal(later.alreadyEarned, true)
    assert.equal(later.points, 0)
    submission(db, 'second', 'later')
    db.exec("UPDATE submissions SET status = 'accepted' WHERE id = 'second'")
    assert.equal(awarded(), 69)
  } finally {
    db.close()
  }
})

test('active destination survives GPS and uploads and changes only after a valid destination start', async () => {
  const db = database()
  const d1 = {
    prepare: (sql) => ({
      bind: (...args) => ({
        first: async () => db.prepare(sql).get(...args) ?? null,
        run: async () => db.prepare(sql).run(...args),
      }),
    }),
  }
  const origin = { latitude: 0, longitude: 0.01, accuracy: 5, locationId: 1 }
  const destination = () =>
    db.prepare('SELECT destination_id FROM trips WHERE id = ?').get('trip')
      .destination_id
  try {
    await quoteTripDestination(d1, 'owner', 'trip', origin)
    assert.equal(destination(), 1)
    const updated = await recordPosition(d1, 'owner', origin, 'trip')
    assert.equal(updated.destination_id, 1)
    const stationary = await recordPosition(d1, 'owner', origin, 'trip')
    assert.equal(stationary.destination_id, 1)
    submission(db, 'photo', 'trip')
    assert.equal(destination(), 1)
    await quoteTripDestination(d1, 'owner', 'trip', {
      ...origin,
      locationId: 2,
    })
    assert.equal(destination(), 2)
    // Returning to an already quoted stop must still update the destination.
    await quoteTripDestination(d1, 'owner', 'trip', origin)
    assert.equal(destination(), 1)
    await assert.rejects(
      quoteTripDestination(d1, 'other', 'trip', { ...origin, locationId: 2 }),
      /unavailable/,
    )
    await assert.rejects(
      quoteTripDestination(d1, 'owner', 'trip', { ...origin, locationId: 99 }),
      /unavailable/,
    )
    assert.equal(destination(), 1)
  } finally {
    db.close()
  }
})

test('profile lists all accepted places and sums distinct trip awards per place', () => {
  const row = {
    locationId: 1,
    locationName: 'One',
    tripId: 'trip',
    points: 100,
    status: 'accepted',
  }
  assert.deepEqual(
    summarizeVisitedLocations([
      row,
      row,
      { ...row, tripId: 'second-trip', points: 25 },
      {
        ...row,
        locationId: 2,
        locationName: 'Legacy',
        tripId: null,
        points: null,
      },
      { ...row, locationId: 3, status: 'pending' },
      { ...row, locationId: 4, status: 'rejected' },
    ]),
    [
      { id: 1, name: 'One', points: 125 },
      { id: 2, name: 'Legacy', points: 0 },
    ],
  )
  assert.deepEqual(summarizeVisitedLocations([]), [])
})

test('leaderboard ranks only earned points, limits to ten, and resolves ties consistently', () => {
  const db = database()
  try {
    assert.equal(db.prepare(LEADERBOARD_SQL).all().length, 2)
    for (let i = 0; i < 12; i++) {
      const id = `ranked-${String(i).padStart(2, '0')}`
      db.prepare(
        `INSERT INTO user (id, name, email, created_at, updated_at)
        VALUES (?, 'Explorer', ?, 0, 0)`,
      ).run(id, `${id}@example.com`)
      db.prepare(
        `INSERT INTO trips (id, user_id, latitude, longitude, created_at)
        VALUES (?, ?, 0, 0, 0)`,
      ).run(id, id)
      db.prepare(
        `INSERT INTO trip_locations
        (trip_id, location_id, distance_meters, cumulative_meters, points)
        VALUES (?, 1, 0, 0, ?)`,
      ).run(id, Math.floor(i / 2) * 100)
      submission(db, `${id}-accepted`, id, 1, 'accepted', id)
      submission(db, `${id}-duplicate`, id, 1, 'accepted', id)
    }
    // A larger award awaiting review must not beat accepted awards.
    db.exec(`INSERT INTO trip_locations
      (trip_id, location_id, distance_meters, cumulative_meters, points)
      VALUES ('trip', 1, 0, 0, 10000)`)
    submission(db, 'pending', 'trip')
    submission(db, 'rejected', 'trip', 1, 'rejected')
    submission(db, 'wrong-owner', 'trip', 1, 'accepted', 'other')
    const rows = db.prepare(LEADERBOARD_SQL).all()
    assert.equal(rows.length, 10)
    assert.deepEqual(
      rows.map((row) => row.id),
      [
        'ranked-10',
        'ranked-11',
        'ranked-08',
        'ranked-09',
        'ranked-06',
        'ranked-07',
        'ranked-04',
        'ranked-05',
        'ranked-02',
        'ranked-03',
      ],
    )
    for (const row of rows) {
      assert.deepEqual(Object.keys(row).sort(), ['id', 'name', 'points'])
      assert.equal(row.points, db.prepare(POINTS_TOTAL_SQL).get(row.id).points)
      assert.deepEqual(
        db.prepare(`${PUBLIC_USERS_SQL} WHERE u.id = ?1`).get(row.id),
        row,
      )
    }
    db.exec(
      "UPDATE submissions SET status = 'rejected' WHERE user_id = 'ranked-10'",
    )
    assert.equal(db.prepare(LEADERBOARD_SQL).all()[0].id, 'ranked-11')
    assert.equal(
      db.prepare(`${PUBLIC_USERS_SQL} WHERE u.id = ?1`).get('missing'),
      undefined,
    )
    assert.equal(
      db.prepare(`${PUBLIC_USERS_SQL} WHERE u.id = ?1`).get('owner').points,
      0,
    )
    db.exec('DELETE FROM user')
    assert.deepEqual(db.prepare(LEADERBOARD_SQL).all(), [])
  } finally {
    db.close()
  }
})

test('rough starts are allowed but cannot create phantom mileage when precision improves', async () => {
  const rough = { latitude: 0, longitude: 0, accuracy: 500, locationId: 1 }
  assert.deepEqual(validateTripStart(rough), rough)
  assert.throws(() => validateTripPosition(rough), /GPS fix/)
  assert.throws(
    () => validateTripStart({ ...rough, accuracy: 1001 }),
    /GPS fix/,
  )
  const db = database()
  const d1 = {
    prepare: (sql) => ({
      bind: (...args) => ({
        first: async () => db.prepare(sql).get(...args) ?? null,
      }),
    }),
  }
  try {
    db.exec('UPDATE trips SET accuracy = 500')
    const first = await recordPosition(
      d1,
      'owner',
      { latitude: 0, longitude: 0.005, accuracy: 10 },
      'trip',
    )
    assert.equal(first.distance_meters, 0)
    assert.equal(first.longitude, 0.005)
    assert.equal(first.accuracy, 10)
    const next = await recordPosition(
      d1,
      'owner',
      { latitude: 0, longitude: 0.006, accuracy: 10 },
      'trip',
    )
    assert.ok(next.distance_meters > 111 && next.distance_meters < 112)
  } finally {
    db.close()
  }
})

test('trip starts require a valid destination and ignore client-supplied point amounts', () => {
  const position = { latitude: 0, longitude: 0, accuracy: 500 }
  for (const locationId of [undefined, null, -1, 0, 1.5, '1']) {
    assert.throws(
      () => validateTripStart({ ...position, locationId }),
      /destination/,
    )
  }
  assert.deepEqual(
    validateTripStart({ ...position, locationId: 1, points: 99999 }),
    { ...position, locationId: 1 },
  )
})

test('account place summaries use the shared award once for route and legacy photos', () => {
  const result = summarizeVisitedLocations([
    {
      locationId: 1,
      locationName: 'One',
      status: 'accepted',
      tripId: null,
      points: 10,
      awardedPoints: 10,
    },
    {
      locationId: 1,
      locationName: 'One',
      status: 'accepted',
      tripId: 'legacy',
      points: 100,
      awardedPoints: 10,
    },
  ])
  assert.deepEqual(result, [{ id: 1, name: 'One', points: 10 }])
})

test('arriving faster than biking pace voids the quote before review awards it', async () => {
  const db = database()
  const d1 = {
    prepare: (sql) => ({
      bind: (...args) => ({
        first: async () => db.prepare(sql).get(...args) ?? null,
        run: async () => {
          const r = db.prepare(sql).run(...args)
          return { meta: { changes: Number(r.changes) } }
        },
      }),
    }),
  }
  const origin = { latitude: 0, longitude: 0.01, accuracy: 5, locationId: 1 }
  try {
    const quote = await quoteTripDestination(d1, 'owner', 'trip', origin)
    const seconds = quote.distanceMeters / MAX_TRIP_SPEED_MPS
    // Just slower than the cap (trip created_at = 0) keeps the quote.
    assert.equal(
      await voidFastTrip(d1, 'trip', 1, seconds * 1000 + 1000),
      false,
    )
    assert.equal((await getTripReward(d1, 'owner', 'trip', 1)).points, 69)
    assert.equal(await voidFastTrip(d1, 'trip', 1, seconds * 500), true)
    assert.equal((await getTripReward(d1, 'owner', 'trip', 1)).points, 0)
    // Waiting and resubmitting cannot restore it; review awards 0.
    assert.equal(await voidFastTrip(d1, 'trip', 1, 1e12), false)
    submission(db, 'fast', 'trip', 1, 'pending')
    db.exec("UPDATE submissions SET status = 'accepted'")
    assert.equal(db.prepare(POINTS_TOTAL_SQL).get('owner').points, 0)
  } finally {
    db.close()
  }
})

test('starts farther than two miles quote the 200-point cap', async () => {
  const db = database()
  const d1 = {
    prepare: (sql) => ({
      bind: (...args) => ({
        first: async () => db.prepare(sql).get(...args) ?? null,
        run: async () => db.prepare(sql).run(...args),
      }),
    }),
  }
  try {
    // ~1,000 km away, like starting a trip in Florida.
    const quote = await quoteTripDestination(d1, 'owner', 'trip', {
      latitude: 9,
      longitude: 0,
      accuracy: 10,
      locationId: 1,
    })
    assert.equal(quote.points, 200)
    assert.equal(quote.distanceMeters, MAX_QUOTE_METERS)
  } finally {
    db.close()
  }
})
