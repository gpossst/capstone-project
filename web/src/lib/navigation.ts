// Walking turn-by-turn guidance on top of the public OSM foot router.
// ponytail: FOSSGIS demo server (fair-use, no SLA); self-host OSRM if traffic grows.
const ROUTER = 'https://routing.openstreetmap.de/routed-foot/route/v1/foot'
const R = 6371000
const RAD = Math.PI / 180

export type LatLng = [number, number]
export type Step = { along: number; text: string }
export type WalkingRoute = { path: LatLng[]; steps: Step[]; length: number }

type OsrmStep = {
  distance: number
  name: string
  maneuver: { type: string; modifier?: string }
}

export function instruction({ name, maneuver }: OsrmStep): string {
  if (maneuver.type === 'arrive') return 'Arrive at your destination'
  const m = maneuver.modifier
  const verb =
    m === 'uturn'
      ? 'Make a U-turn'
      : m && m !== 'straight' && maneuver.type !== 'depart'
        ? `Turn ${m}`
        : maneuver.type === 'depart'
          ? 'Head out'
          : 'Continue straight'
  return name ? `${verb} onto ${name}` : verb
}

export async function fetchWalkingRoute(
  from: LatLng,
  to: LatLng,
  signal?: AbortSignal,
): Promise<WalkingRoute> {
  const response = await fetch(
    `${ROUTER}/${from[1]},${from[0]};${to[1]},${to[0]}?overview=full&geometries=geojson&steps=true`,
    { signal },
  )
  const body: {
    code: string
    routes?: {
      distance: number
      geometry: { coordinates: [number, number][] }
      legs: { steps: OsrmStep[] }[]
    }[]
  } = await response.json()
  const route = body.routes?.[0]
  if (!response.ok || body.code !== 'Ok' || !route)
    throw new Error('No walking route found.')
  let along = 0
  const steps = route.legs[0].steps.map((step) => {
    const result = { along, text: instruction(step) }
    along += step.distance
    return result
  })
  return {
    path: route.geometry.coordinates.map(([lng, lat]) => [lat, lng]),
    steps,
    length: route.distance,
  }
}

export function bearing(from: LatLng, to: LatLng): number {
  const [a, b] = [from[0] * RAD, to[0] * RAD]
  const dLng = (to[1] - from[1]) * RAD
  const y = Math.sin(dLng) * Math.cos(b)
  const x =
    Math.cos(a) * Math.sin(b) - Math.sin(a) * Math.cos(b) * Math.cos(dLng)
  return (Math.atan2(y, x) / RAD + 360) % 360
}

// Flat-earth meters around `origin`; accurate enough at walking scale.
function local(origin: LatLng, point: LatLng): [number, number] {
  return [
    (point[1] - origin[1]) * RAD * R * Math.cos(origin[0] * RAD),
    (point[0] - origin[0]) * RAD * R,
  ]
}

// Where along the path the walker is, and how far off the path they are.
export function progress(path: LatLng[], here: LatLng) {
  let best = { along: 0, offRoute: Infinity }
  let along = 0
  for (let i = 1; i < path.length; i++) {
    const [ax, ay] = local(here, path[i - 1])
    const [bx, by] = local(here, path[i])
    const [dx, dy] = [bx - ax, by - ay]
    const length = Math.hypot(dx, dy)
    const t = length
      ? Math.min(1, Math.max(0, -(ax * dx + ay * dy) / length ** 2))
      : 0
    const offRoute = Math.hypot(ax + t * dx, ay + t * dy)
    if (offRoute < best.offRoute) best = { along: along + t * length, offRoute }
    along += length
  }
  return best
}

export function pointAt(path: LatLng[], meters: number): LatLng {
  for (let i = 1; i < path.length; i++) {
    const [dx, dy] = local(path[i - 1], path[i])
    const length = Math.hypot(dx, dy)
    if (meters <= length && length) {
      const t = meters / length
      return [
        path[i - 1][0] + t * (path[i][0] - path[i - 1][0]),
        path[i - 1][1] + t * (path[i][1] - path[i - 1][1]),
      ]
    }
    meters -= length
  }
  return path[path.length - 1]
}

export function guidance(route: WalkingRoute, here: LatLng) {
  const { along, offRoute } = progress(route.path, here)
  const next =
    route.steps.find((step) => step.along > along + 5) ??
    route.steps[route.steps.length - 1]
  return {
    offRoute,
    // Face a point a little ahead so the heading turns before the corner, not after.
    heading: bearing(here, pointAt(route.path, along + 20)),
    next: next.text,
    toNext: Math.max(0, next.along - along),
    remaining: Math.max(0, route.length - along),
  }
}

export function formatDistance(meters: number): string {
  const feet = meters * 3.28084
  return feet < 1000
    ? `${Math.round(feet / 10) * 10} ft`
    : `${(meters / 1609.344).toFixed(1)} mi`
}
