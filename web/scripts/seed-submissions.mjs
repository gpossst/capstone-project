import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const quote = (value) => `'${String(value).replaceAll("'", "''")}'`
const scenarios = [
  ['pending', 85, 1, null],
  ['pending', 140, 4, null],
  [
    'accepted',
    120,
    26,
    '[Demo] Photo approved. Your location visit is confirmed.',
  ],
  ['accepted', 112, 50, '[Demo] Clear photo of the marker. Points awarded!'],
  [
    'rejected',
    95,
    74,
    '[Demo] The marker is not visible. Please take a clearer photo and submit again.',
  ],
  [
    'rejected',
    60,
    98,
    '[Demo] This photo shows the wrong location. Return to the marker and try again.',
  ],
]

export function buildSeed(userId, locations, now) {
  assert.equal(
    locations.length,
    scenarios.length,
    'Six sample locations are required.',
  )
  return scenarios
    .map(([status, points, hoursAgo, note], index) => {
      const location = locations[index]
      const id = quote(`demo-submission-${userId}-${index + 1}`)
      const owner = quote(userId)
      const created = now - hoursAgo * 3600000
      const updated = status === 'pending' ? created : created + 1800000
      return `
INSERT OR IGNORE INTO trips (id, user_id, latitude, longitude, accuracy, distance_meters, destination_id, created_at, ended_at)
VALUES (${id}, ${owner}, ${location.latitude}, ${location.longitude}, 5, ${points * 16.09344}, ${location.id}, ${created - 3600000}, ${created});
INSERT OR IGNORE INTO trip_locations (trip_id, location_id, distance_meters, cumulative_meters, points)
VALUES (${id}, ${location.id}, ${points * 16.09344}, ${points * 16.09344}, ${points});
INSERT OR IGNORE INTO submissions (id, user_id, location_id, trip_id, status, latitude, longitude, accuracy, photo_key, photo_type, review_note, created_at, updated_at)
VALUES (${id}, ${owner}, ${location.id}, ${id}, ${quote(status)}, ${location.latitude}, ${location.longitude}, 5, ${quote(`submissions/${userId}/demo-${index + 1}`)}, 'image/png', ${note === null ? 'NULL' : quote(note)}, ${created}, ${updated});`
    })
    .join('\n')
}

function main() {
  const args = process.argv.slice(2)
  const email = args.find((arg) => !arg.startsWith('--'))
  assert.ok(
    email &&
      args.every(
        (arg) => arg === email || ['--remote', '--r2-remote'].includes(arg),
      ),
    'Usage: npm run db:seed:submissions -- user@example.com [--remote] [--r2-remote]',
  )
  const target = args.includes('--remote') ? '--remote' : '--local'
   const wrangler = (...command) =>
    execFileSync(
      process.execPath,
      [join(root, 'node_modules/wrangler/bin/wrangler.js'), ...command],
      {
        cwd: root,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'inherit'],
      },
    )
  const query = (sql) =>
    JSON.parse(
      wrangler('d1', 'execute', 'DB', target, '--command', sql, '--json'),
    )[0].results
  const [user] = query(
    `SELECT id, name FROM user WHERE email = ${quote(email)}`,
  )
  assert.ok(user, 'No account with that email. Sign up first.')
  const locations = query(
    "SELECT id, latitude, longitude FROM locations WHERE type = 'sample' ORDER BY id LIMIT 6",
  )
  const sql = buildSeed(user.id, locations, Date.now())
  const temp = mkdtempSync(join(tmpdir(), 'capstone-demo-'))
  try {
    // D1 and R2 targets are separate because development uses remote D1 and local R2.
    for (let index = 1; index <= scenarios.length; index++) {
      wrangler(
        'r2',
        'object',
        'put',
        `capstone-submissions/submissions/${user.id}/demo-${index}`,
        args.includes('--r2-remote') ? '--remote' : '--local',
        '--file',
        join(root, 'seeds/submissions/demo.png'),
        '--content-type',
        'image/png',
      )
    }
    const file = join(temp, 'submissions.sql')
    writeFileSync(file, sql)
    wrangler('d1', 'execute', 'DB', target, '--file', file, '--json')
    const rows = query(
      `SELECT status, COUNT(*) AS count FROM submissions WHERE user_id = ${quote(user.id)} AND id IN (${scenarios.map((_, index) => quote(`demo-submission-${user.id}-${index + 1}`)).join(',')}) GROUP BY status`,
    )
    assert.equal(
      rows.reduce((sum, row) => sum + row.count, 0),
      6,
    )
    console.log(`Demo submissions ready for ${user.name} (${email}):`, rows)
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main()
