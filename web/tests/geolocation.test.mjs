import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  getCurrentPosition,
  getRoutingPosition,
  needsArrivalAccuracy,
} from '../src/lib/geolocation.ts'

test('requests a fresh accurate GPS fix and returns it', async () => {
  const fix = { coords: { latitude: 37.23, longitude: -80.41, accuracy: 5 } }
  const geolocation = {
    getCurrentPosition(resolve, _reject, options) {
      assert.deepEqual(options, {
        enableHighAccuracy: true,
        maximumAge: 0,
        timeout: 15_000,
      })
      resolve(fix)
    },
  }
  assert.equal(await getCurrentPosition(geolocation), fix)
})

for (const [code, message] of [
  [1, /Location access is blocked/],
  [2, /could not determine your location/],
  [3, /Finding your location took too long/],
  [99, /Your location is unavailable/],
]) {
  test(`turns browser location error ${code} into an actionable Error`, async () => {
    // Browser GPS errors do not inherit from Error.
    const geolocation = {
      getCurrentPosition(_resolve, reject) {
        reject({ code })
      },
    }
    await assert.rejects(getCurrentPosition(geolocation), (error) => {
      assert.ok(error instanceof Error)
      assert.match(error.message, message)
      return true
    })
  })
}

test('explains when geolocation is unavailable', async () => {
  await assert.rejects(getCurrentPosition(null), /HTTPS or localhost/)
})

test('directions reuse a recent rough fix without a new location request', async () => {
  const fix = {
    timestamp: Date.now(),
    coords: { latitude: 0, longitude: 0, accuracy: 500 },
  }
  assert.equal(
    await getRoutingPosition(fix, {
      getCurrentPosition() {
        assert.fail('unnecessary request')
      },
    }),
    fix,
  )
})

test('directions refresh stale fixes using normal accuracy and reject unusably rough results', async () => {
  const fix = {
    timestamp: Date.now(),
    coords: { latitude: 0, longitude: 0, accuracy: 500 },
  }
  const geo = {
    getCurrentPosition(resolve, reject, options) {
      assert.equal(options.enableHighAccuracy, false)
      assert.equal(options.maximumAge, 30_000)
      resolve(fix)
    },
  }
  assert.equal(
    await getRoutingPosition({ ...fix, timestamp: Date.now() - 60_000 }, geo),
    fix,
  )
  fix.coords.accuracy = 2000
  await assert.rejects(getRoutingPosition(null, geo), /too approximate/)
})

test('arrival precision starts near the destination including location uncertainty', () => {
  const fix = { coords: { latitude: 0, longitude: 0, accuracy: 50 } }
  assert.equal(
    needsArrivalAccuracy(fix, { latitude: 0, longitude: 0.002 }),
    true,
  )
  assert.equal(
    needsArrivalAccuracy(fix, { latitude: 0, longitude: 0.01 }),
    false,
  )
  fix.coords.accuracy = 1000
  assert.equal(
    needsArrivalAccuracy(fix, { latitude: 0, longitude: 0.01 }),
    true,
  )
})
