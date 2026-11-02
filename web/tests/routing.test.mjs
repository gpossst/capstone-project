import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  routeDistance,
  validateRouteTrace,
  METERS_PER_POINT,
  MAX_ROUTE_SAMPLES,
} from '../src/lib/routing.ts'

const fix = (meters, timestamp = 0, accuracy = 1) => ({
  latitude: 0,
  longitude: ((meters / 6371000) * 180) / Math.PI,
  accuracy,
  timestamp,
})

test('route mileage sums traveled segments, including turns and the return journey', () => {
  const distance = routeDistance([fix(0), fix(100, 10000), fix(0, 20000)])
  assert.ok(Math.abs(distance - 200) < 0.00001)
  assert.equal(Math.floor(distance / METERS_PER_POINT), 12)
  assert.equal(routeDistance([]), 0)
  assert.equal(routeDistance([fix(0)]), 0)
})

test('stationary jitter accumulates against the anchor until real movement is detected', () => {
  assert.equal(routeDistance([fix(0), fix(2, 5000), fix(0, 10000)]), 0)
  assert.ok(
    Math.abs(routeDistance([fix(0), fix(2, 5000), fix(6, 10000)]) - 6) < 0.001,
  )
})

test('slow steady walking counts even when each step is under the accuracy threshold', () => {
  // 300 m over 10 minutes, a fix every 5 s at 40 m accuracy.
  const samples = Array.from({ length: 121 }, (_, i) =>
    fix(i * 2.5, i * 5000, 40),
  )
  assert.ok(routeDistance(samples) >= 280)
})

test('inaccurate fixes, gaps, out-of-order samples and jumps cannot add miles', () => {
  for (const samples of [
    [fix(0), fix(100, 5000, 51), fix(200, 10000)],
    [fix(0), fix(100, 61000)],
    [fix(0), fix(1000, 1000)],
    [fix(0, 1000), fix(100, 999)],
    // Standing still for a minute, then a 1 km jump in 5 s.
    [
      ...Array.from({ length: 13 }, (_, i) => fix(0, i * 5000)),
      fix(1000, 65000),
    ],
  ])
    assert.equal(routeDistance(samples), 0)
})

test('route traces validate every coordinate, timestamp, accuracy and size', () => {
  assert.deepEqual(
    validateRouteTrace({ id: 'route', fixes: [fix(0), fix(100, 10000)] }).fixes
      .length,
    2,
  )
  for (const value of [
    null,
    {},
    { id: 1, fixes: [] },
    { id: 'a', fixes: [null] },
    { id: 'a', fixes: [fix(0, 1), fix(0, 1)] },
    { id: 'a', fixes: [fix(0, -1)] },
    { id: 'a', fixes: [{ ...fix(0), latitude: 91 }] },
    { id: 'a', fixes: [fix(0, 1, -1)] },
    { id: 'a', fixes: [fix(0, 1, Infinity)] },
    { id: 'a', fixes: Array(MAX_ROUTE_SAMPLES + 1).fill(fix(0)) },
  ])
    assert.throws(() => validateRouteTrace(value), /Invalid|time order/)
})
