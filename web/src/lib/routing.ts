import { distanceMeters, validateCoordinates } from './submissions'

export const METERS_PER_POINT = 16.09344
export const MAX_ROUTE_SAMPLES = 10_000
export const MAX_ROUTE_DURATION_MS = 12 * 60 * 60 * 1000

export type RouteFix = {
  latitude: number
  longitude: number
  accuracy: number
  timestamp: number
}

export function validateRouteFix(value: unknown): RouteFix {
  if (!value || typeof value !== 'object')
    throw new Error('Invalid route sample.')
  const fix = value as RouteFix
  if (
    !validateCoordinates(fix.latitude, fix.longitude) ||
    !Number.isFinite(fix.accuracy) ||
    fix.accuracy < 0 ||
    !Number.isSafeInteger(fix.timestamp) ||
    fix.timestamp < 0
  ) {
    throw new Error('Invalid route sample.')
  }
  return {
    latitude: fix.latitude,
    longitude: fix.longitude,
    accuracy: fix.accuracy,
    timestamp: fix.timestamp,
  }
}

// Keep the same GPS noise, gap and speed rules in the live counter and on the server.
export function routeDistance(fixes: RouteFix[]): number {
  let previous: RouteFix | undefined
  // Gaps are measured from the last fix, not the anchor, so slow walking
  // that stays under the noise threshold for a while still counts.
  let lastTimestamp = 0
  let distance = 0
  for (const fix of fixes) {
    if (fix.accuracy > 50) {
      previous = undefined
      continue
    }
    const gap = (fix.timestamp - lastTimestamp) / 1000
    lastTimestamp = fix.timestamp
    if (previous) {
      const seconds = (fix.timestamp - previous.timestamp) / 1000
      const meters = distanceMeters(
        previous.latitude,
        previous.longitude,
        fix.latitude,
        fix.longitude,
      )
      if (seconds <= 0) continue
      if (gap > 60 || meters / seconds > 60) {
        previous = fix
        continue
      }
      if (meters < Math.max(5, previous.accuracy, fix.accuracy)) continue
      distance += meters
    }
    previous = fix
  }
  return distance
}

export function validateRouteTrace(value: unknown): {
  id: string
  fixes: RouteFix[]
} {
  if (!value || typeof value !== 'object') throw new Error('Invalid route.')
  const data = value as Record<string, unknown>
  if (
    typeof data.id !== 'string' ||
    data.id.length > 100 ||
    !data.id ||
    !Array.isArray(data.fixes) ||
    data.fixes.length > MAX_ROUTE_SAMPLES
  ) {
    throw new Error('Invalid route.')
  }
  const fixes = data.fixes.map(validateRouteFix)
  if (
    fixes.some((fix, i) => i > 0 && fix.timestamp <= fixes[i - 1].timestamp)
  ) {
    throw new Error('Route samples must be in time order.')
  }
  return { id: data.id, fixes }
}

export function validateLocationId(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0)
    throw new Error('Invalid location ID.')
  return value
}
