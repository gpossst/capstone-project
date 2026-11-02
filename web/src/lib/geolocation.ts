import { distanceMeters } from './submissions'

export function getCurrentPosition(
  geolocation: Geolocation | undefined = typeof navigator === 'undefined'
    ? undefined
    : navigator.geolocation,
  options: PositionOptions = {
    enableHighAccuracy: true,
    maximumAge: 0,
    timeout: 15_000,
  },
): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) => {
    if (!geolocation) {
      reject(
        new Error(
          'Location requires a supported browser and HTTPS or localhost.',
        ),
      )
      return
    }
    geolocation.getCurrentPosition(
      resolve,
      (error) => {
        const messages: Record<number, string> = {
          1: 'Location access is blocked. Enable it in your browser and device settings, then try again.',
          2: 'Your device could not determine your location. Check that location services are enabled, then try again.',
          3: 'Finding your location took too long. Your device has not returned a location yet. Try again.',
        }
        reject(
          new Error(
            messages[error.code] ?? 'Your location is unavailable. Try again.',
          ),
        )
      },
      options,
    )
  })
}

export async function getRoutingPosition(
  cached: GeolocationPosition | null,
  geolocation?: Geolocation,
) {
  const usable = (fix: GeolocationPosition) =>
    Date.now() - fix.timestamp >= 0 &&
    Date.now() - fix.timestamp <= 30_000 &&
    Number.isFinite(fix.coords.accuracy) &&
    fix.coords.accuracy >= 0 &&
    fix.coords.accuracy <= 1000
  if (cached && usable(cached)) return cached
  const fix = await getCurrentPosition(geolocation, {
    enableHighAccuracy: false,
    maximumAge: 30_000,
    timeout: 15_000,
  })
  if (!usable(fix))
    throw new Error(
      'Your location is too approximate for directions. Try again.',
    )
  return fix
}

export function needsArrivalAccuracy(
  fix: GeolocationPosition,
  destination: { latitude: number; longitude: number },
) {
  return (
    distanceMeters(
      fix.coords.latitude,
      fix.coords.longitude,
      destination.latitude,
      destination.longitude,
    ) <=
    200 + fix.coords.accuracy
  )
}
