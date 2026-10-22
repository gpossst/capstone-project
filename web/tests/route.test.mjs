import assert from 'node:assert/strict'
import { test } from 'node:test'
import { followRoute } from '../src/lib/route.ts'

// An L-shaped route: ~111 m north, then ~89 m east.
const route = [
  [37.229, -80.414],
  [37.23, -80.414],
  [37.23, -80.413],
]

test('drops the walked part and points along the route', () => {
  const start = followRoute(route, [37.229, -80.414])
  assert.equal(start.remaining.length, 3)
  assert.ok(Math.abs(start.bearing) < 1, `bearing ${start.bearing}`)
  assert.ok(Math.abs(start.meters - 200) < 5, `meters ${start.meters}`)

  // Slightly off the line, past the corner: snaps onto the eastward leg.
  const later = followRoute(route, [37.23001, -80.4135])
  assert.equal(later.remaining.length, 2)
  assert.ok(Math.abs(later.remaining[0][1] + 80.4135) < 1e-9)
  assert.ok(Math.abs(later.bearing - 90) < 1, `bearing ${later.bearing}`)
  assert.ok(Math.abs(later.meters - 44) < 2, `meters ${later.meters}`)
})
