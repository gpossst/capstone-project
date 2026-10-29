import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bearing, guidance, instruction } from '../src/lib/navigation.ts'

// ~111 m per 0.001° of latitude; an L-shaped walk north then east.
const route = {
  path: [
    [0, 0],
    [0.001, 0],
    [0.001, 0.001],
  ],
  steps: [
    { along: 0, text: 'Head out' },
    { along: 111.2, text: 'Turn right' },
    { along: 222.4, text: 'Arrive at your destination' },
  ],
  length: 222.4,
}

test('bearing points north and east', () => {
  assert.ok(Math.abs(bearing([0, 0], [1, 0])) < 1e-9)
  assert.ok(Math.abs(bearing([0, 0], [0, 1]) - 90) < 1e-9)
})

test('guidance faces along the route and announces the next turn', () => {
  const start = guidance(route, [0.0002, 0])
  assert.ok(start.offRoute < 1)
  assert.ok(Math.abs(start.heading) < 1 || Math.abs(start.heading - 360) < 1)
  assert.equal(start.next, 'Turn right')
  assert.ok(Math.abs(start.toNext - 89) < 1)

  const corner = guidance(route, [0.00099, 0])
  assert.ok(corner.heading > 30 && corner.heading < 90, String(corner.heading))
  assert.ok(Math.abs(corner.remaining - 112.5) < 1)
})

test('guidance flags walkers who leave the route', () => {
  assert.ok(guidance(route, [0.0005, 0.0005]).offRoute > 40)
})

test('instruction text', () => {
  const step = (type, modifier, name = '') => ({
    distance: 0,
    name,
    maneuver: { type, modifier },
  })
  assert.equal(
    instruction(step('turn', 'left', 'Main St')),
    'Turn left onto Main St',
  )
  assert.equal(instruction(step('depart', 'right')), 'Head out')
  assert.equal(
    instruction(step('new name', 'straight', 'Oak')),
    'Continue straight onto Oak',
  )
  assert.equal(
    instruction(step('arrive', 'left')),
    'Arrive at your destination',
  )
})
