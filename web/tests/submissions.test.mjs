import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  ALLOWED_PHOTO_TYPES,
  MAX_PHOTO_BYTES,
  MAX_PHOTOS,
  SUBMISSION_RADIUS_METERS,
  distanceMeters,
  hasValidPhotoSignature,
  isAllowedPhotoType,
  validateCoordinates,
} from '../src/lib/submissions.ts'

test('submission radius and haversine distance', () => {
  assert.equal(SUBMISSION_RADIUS_METERS, 30.48)
  assert.equal(distanceMeters(37, -80, 37, -80), 0)
  assert.ok(distanceMeters(0, 0, 0, 0.001) > 100)
  assert.ok(distanceMeters(0, 0, 0, 0.0001) < SUBMISSION_RADIUS_METERS)
})

test('photo formats and size limit are explicit', () => {
  assert.deepEqual(ALLOWED_PHOTO_TYPES, [
    'image/jpeg',
    'image/png',
    'image/webp',
  ])
  assert.equal(MAX_PHOTO_BYTES, 10 * 1024 * 1024)
  for (const type of ALLOWED_PHOTO_TYPES)
    assert.equal(isAllowedPhotoType(type), true)
  assert.equal(isAllowedPhotoType('image/svg+xml'), false)
})

test('photo content must match the declared format signature', () => {
  const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0x00])
  const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const webp = new Uint8Array(12)
  webp.set(Buffer.from('RIFF'), 0)
  webp.set(Buffer.from('WEBP'), 8)
  assert.equal(hasValidPhotoSignature(jpeg, 'image/jpeg'), true)
  assert.equal(hasValidPhotoSignature(png, 'image/png'), true)
  assert.equal(hasValidPhotoSignature(webp, 'image/webp'), true)
  assert.equal(hasValidPhotoSignature(jpeg, 'image/png'), false)
  assert.equal(hasValidPhotoSignature(new Uint8Array(8), 'image/png'), false)
})

test('coordinates reject non-finite and out-of-range values', () => {
  assert.equal(validateCoordinates(90, 180), true)
  assert.equal(validateCoordinates(-90, -180), true)
  assert.equal(validateCoordinates(90.01, 0), false)
  assert.equal(validateCoordinates(0, Infinity), false)
  assert.equal(validateCoordinates('1', 0), false)
})

test('upload validation rejects missing fields, invalid IDs, empty and oversized photos', async () => {
  const { validateUpload } = await import('../src/lib/submissions.ts')
  const form = () => {
    const data = new FormData()
    data.set('locationId', '1')
    data.set('latitude', '37.2')
    data.set('longitude', '-80.4')
    data.set('accuracy', '5')
    data.set(
      'photo',
      new File([Uint8Array.from([0xff, 0xd8, 0xff])], 'photo.jpg', {
        type: 'image/jpeg',
      }),
    )
    return data
  }
  assert.equal(validateUpload(form()).locationId, 1)
  const mixedMileage = form()
  mixedMileage.set('tripId', '12345678-1234-1234-1234-123456789abc')
  mixedMileage.set('routeId', 'route')
  assert.throws(() => validateUpload(mixedMileage), /one mileage source/)

  for (const field of ['latitude', 'longitude', 'accuracy', 'locationId']) {
    const missing = form()
    missing.delete(field)
    assert.throws(() => validateUpload(missing), /Missing/)
    const blank = form()
    blank.set(field, ' ')
    assert.throws(() => validateUpload(blank), /Missing/)
  }
  for (const [field, value] of [
    ['locationId', '1.5'],
    ['latitude', 'NaN'],
    ['longitude', '181'],
    ['accuracy', '-1'],
  ]) {
    const invalid = form()
    invalid.set(field, value)
    assert.throws(() => validateUpload(invalid), /Invalid/)
  }
  for (const size of [0, MAX_PHOTO_BYTES + 1]) {
    const invalid = form()
    invalid.set(
      'photo',
      new File([new Uint8Array(size)], 'photo.jpg', { type: 'image/jpeg' }),
    )
    assert.throws(() => validateUpload(invalid), /Photo must/)
  }
  const jpeg = () =>
    new File([Uint8Array.from([0xff, 0xd8, 0xff])], 'photo.jpg', {
      type: 'image/jpeg',
    })
  const several = form()
  for (let n = 1; n < MAX_PHOTOS; n++) several.append('photo', jpeg())
  assert.equal(validateUpload(several).photos.length, MAX_PHOTOS)
  several.append('photo', jpeg())
  assert.throws(() => validateUpload(several), /between 1 and 5 photos/)
  const none = form()
  none.delete('photo')
  assert.throws(() => validateUpload(none), /between 1 and 5 photos/)
  const badSecond = form()
  badSecond.append('photo', new File(['x'], 'a.gif', { type: 'image/gif' }))
  assert.throws(() => validateUpload(badSecond), /Unsupported/)
})

test('distance handles the radius boundary and antimeridian', () => {
  const longitudeAtRadius =
    ((SUBMISSION_RADIUS_METERS / 6_371_000) * 180) / Math.PI
  assert.ok(
    distanceMeters(0, 0, 0, longitudeAtRadius * 0.999) <
      SUBMISSION_RADIUS_METERS,
  )
  assert.ok(
    distanceMeters(0, 0, 0, longitudeAtRadius * 1.001) >
      SUBMISSION_RADIUS_METERS,
  )
  assert.ok(
    distanceMeters(0, 179.9999, 0, -179.9999) < SUBMISSION_RADIUS_METERS,
  )
})

test('existing schema permits multiple rejected submissions per location', async () => {
  const { DatabaseSync } = await import('node:sqlite')
  const { readFileSync, readdirSync } = await import('node:fs')
  const db = new DatabaseSync(':memory:')
  try {
    const migrations = new URL('../drizzle/', import.meta.url)
    const files = readdirSync(migrations)
      .filter((name) => name.endsWith('.sql'))
      .sort()
    for (const file of files) {
      db.exec(readFileSync(new URL(file, migrations), 'utf8'))
    }
    db.exec(`
      INSERT INTO user (id, name, email, created_at, updated_at)
      VALUES ('owner', 'Owner', 'owner@example.com', 0, 0);
      INSERT INTO locations (id, name, latitude, longitude, release_date, created_at, updated_at)
      VALUES (1, 'Location', 0, 0, 0, 0, 0);
    `)
    const insert = db.prepare(`
      INSERT INTO submissions (id, user_id, location_id, status, latitude, longitude,
        accuracy, photo_key, photo_type, review_note, created_at, updated_at)
      VALUES (?, 'owner', 1, ?, 0, 0, 5, ?, 'image/png', 'Review note', 123, 456)
    `)
    for (const status of ['pending', 'accepted', 'rejected']) {
      insert.run(status, status, status)
    }
    insert.run('retry-1', 'rejected', 'retry-1')
    insert.run('retry-2', 'rejected', 'retry-2')
    assert.equal(
      db
        .prepare(
          "SELECT COUNT(*) AS count FROM submissions WHERE status = 'rejected'",
        )
        .get().count,
      3,
    )
    assert.throws(
      () => insert.run('invalid', 'unknown', 'invalid'),
      /CHECK constraint failed/,
    )
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [])
  } finally {
    db.close()
  }
})
