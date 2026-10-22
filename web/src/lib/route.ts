export type LatLng = [number, number]

const METERS_PER_DEGREE = 111_320
const LOOKAHEAD_METERS = 20

// ponytail: flat-earth projection around the user; accurate for walking-scale
// routes, switch to geodesic math if routes span many kilometers.
function project([lat, lng]: LatLng, lat0: number): [number, number] {
  return [
    lng * METERS_PER_DEGREE * Math.cos((lat0 * Math.PI) / 180),
    lat * METERS_PER_DEGREE,
  ]
}

/**
 * Snap the user onto the route and drop the part already walked. Returns the
 * remaining route (starting at the snapped point), its length, and the compass
 * bearing (degrees clockwise from north) the user should walk.
 */
export function followRoute(route: LatLng[], here: LatLng) {
  const lat0 = here[0]
  const [hx, hy] = project(here, lat0)
  let best = { distance: Infinity, index: 0, point: route[0] }
  for (let i = 0; i < route.length - 1; i++) {
    const [ax, ay] = project(route[i], lat0)
    const [bx, by] = project(route[i + 1], lat0)
    const dx = bx - ax
    const dy = by - ay
    const length2 = dx * dx + dy * dy
    const t = length2
      ? Math.min(1, Math.max(0, ((hx - ax) * dx + (hy - ay) * dy) / length2))
      : 0
    const distance = Math.hypot(hx - ax - t * dx, hy - ay - t * dy)
    if (distance < best.distance) {
      const [aLat, aLng] = route[i]
      const [bLat, bLng] = route[i + 1]
      best = {
        distance,
        index: i,
        point: [aLat + t * (bLat - aLat), aLng + t * (bLng - aLng)],
      }
    }
  }

  const remaining = [best.point, ...route.slice(best.index + 1)]
  let meters = 0
  let bearing = 0
  let ahead: LatLng | undefined
  for (let i = 0; i < remaining.length - 1; i++) {
    const [ax, ay] = project(remaining[i], lat0)
    const [bx, by] = project(remaining[i + 1], lat0)
    meters += Math.hypot(bx - ax, by - ay)
    if (!ahead && (meters >= LOOKAHEAD_METERS || i === remaining.length - 2)) {
      ahead = remaining[i + 1]
    }
  }
  if (ahead) {
    const [sx, sy] = project(best.point, lat0)
    const [ex, ey] = project(ahead, lat0)
    bearing = ((Math.atan2(ex - sx, ey - sy) * 180) / Math.PI + 360) % 360
  }
  return { remaining, meters, bearing }
}
