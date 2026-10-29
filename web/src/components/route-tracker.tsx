import { useEffect, useRef, useState } from 'react'
import { startRoute, stopRoute } from '#/lib/routing.functions'
import {
  MAX_ROUTE_SAMPLES,
  METERS_PER_POINT,
  routeDistance,
} from '#/lib/routing'
import type { RouteFix } from '#/lib/routing'

type Tracking = {
  id: string
  locationId: number
  name: string
  startedAt: number
  fixes: RouteFix[]
  stopping: boolean
}
type Saved = { active: Tracking | null; completed: Record<number, string> }
const empty: Saved = { active: null, completed: {} }

export default function RouteTracker({
  userId,
  locations,
  onChange,
  onPosition,
}: {
  userId: string
  locations: { id: number; name: string }[]
  onChange: (completed: Record<number, string>, active: number | null) => void
  onPosition: (position: GeolocationPosition) => void
}) {
  const storageKey = `routing:${userId}`
  const [saved, setSaved] = useState<Saved>(empty)
  const current = useRef(saved)
  const [ready, setReady] = useState(false)
  const [destination, setDestination] = useState('')
  const [busy, setBusy] = useState(false)
  const locked = useRef(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const notify = useRef(onChange)
  const locate = useRef(onPosition)
  notify.current = onChange
  locate.current = onPosition

  function save(next: Saved) {
    current.current = next
    setSaved(next)
    notify.current(next.completed, next.active?.locationId ?? null)
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(next))
    } catch {
      setError(
        'Route recovery is unavailable. Keep this page open until you stop and upload.',
      )
    }
  }

  useEffect(() => {
    let restored = empty
    try {
      const stored = sessionStorage.getItem(storageKey)
      if (stored) restored = JSON.parse(stored) as Saved
    } catch {
      /* A missing recovery record starts a new route. */
    }
    current.current = restored
    setSaved(restored)
    notify.current(restored.completed, restored.active?.locationId ?? null)
    setReady(true)
  }, [storageKey])

  const active = saved.active
  useEffect(() => {
    if (!active || active.stopping) return
    if (!('geolocation' in navigator)) {
      setError('Location tracking is unavailable in this browser.')
      return
    }
    const watch = navigator.geolocation.watchPosition(
      (position) => {
        const route = current.current.active
        if (!route || route.stopping) return
        locate.current(position)
        setError(
          position.coords.accuracy > 50
            ? 'GPS accuracy is too low to count distance. Move to a clearer area and keep routing.'
            : '',
        )
        const last = route.fixes.at(-1)
        if (
          position.timestamp < route.startedAt ||
          (last && position.timestamp - last.timestamp < 5000)
        )
          return
        if (route.fixes.length >= MAX_ROUTE_SAMPLES) {
          setError(
            'Route tracking is full. Stop routing to save your distance.',
          )
          return
        }
        const fix: RouteFix = {
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          accuracy: position.coords.accuracy,
          timestamp: Math.floor(position.timestamp),
        }
        save({
          ...current.current,
          active: { ...route, fixes: [...route.fixes, fix] },
        })
      },
      () =>
        setError(
          'GPS is unavailable. Distance during gaps will not count. Enable location access to continue.',
        ),
      { enableHighAccuracy: true, maximumAge: 0, timeout: 15_000 },
    )
    return () => navigator.geolocation.clearWatch(watch)
    // Replacing sample arrays must not restart the GPS watcher.
  }, [active?.id, active?.stopping])

  async function start() {
    if (locked.current || !destination) return
    locked.current = true
    setBusy(true)
    setError('')
    setMessage('')
    try {
      if (!('geolocation' in navigator))
        throw new Error('Your browser does not support location tracking.')
      await new Promise<GeolocationPosition>((resolve, reject) =>
        navigator.geolocation.getCurrentPosition(resolve, reject, {
          enableHighAccuracy: true,
          maximumAge: 0,
          timeout: 15_000,
        }),
      )
      const location = locations.find((item) => item.id === Number(destination))
      if (!location) throw new Error('Choose a destination.')
      const route = await startRoute({ data: location.id })
      save({
        ...current.current,
        active: {
          ...route,
          locationId: location.id,
          name: location.name,
          fixes: [],
          stopping: false,
        },
      })
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : 'Unable to start routing. Try again.',
      )
    } finally {
      locked.current = false
      setBusy(false)
    }
  }

  async function stop() {
    const route = current.current.active
    if (!route || locked.current) return
    locked.current = true
    setBusy(true)
    setError('')
    // Freeze at the first Stop click, including while a network retry is needed.
    save({ ...current.current, active: { ...route, stopping: true } })
    try {
      const result = await stopRoute({
        data: { id: route.id, fixes: route.fixes },
      })
      setMessage(
        `${(result.distanceMeters / 1609.344).toFixed(3)} miles saved for ${route.name}. Upload a photo there to submit your points for approval.`,
      )
      save({
        active: null,
        completed: {
          ...current.current.completed,
          [route.locationId]: route.id,
        },
      })
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : 'Unable to save your route. Retry Stop routing.',
      )
    } finally {
      locked.current = false
      setBusy(false)
    }
  }

  const meters = active ? routeDistance(active.fixes) : 0
  return (
    <section className="map-upload" aria-label="Route tracking">
      {active ? (
        <>
          <p>
            <strong>Routing to {active.name}</strong>
          </p>
          <p>
            {(meters / 1609.344).toFixed(2)} miles ·{' '}
            {Math.floor(meters / METERS_PER_POINT)} points pending photo
            approval
          </p>
          <button
            type="button"
            className="auth-button"
            disabled={busy}
            onClick={() => void stop()}
          >
            {busy
              ? 'Saving route…'
              : active.stopping
                ? 'Retry Stop routing'
                : 'Stop routing'}
          </button>
          <button
            type="button"
            className="map-location-button"
            disabled={busy}
            onClick={() => {
              save({ ...current.current, active: null })
              setError('')
              setMessage('Route discarded. No distance was submitted.')
            }}
          >
            Discard route
          </button>
          <p className="upload-hint">
            Keep this page open to track distance. Poor GPS readings and gaps
            over a minute do not count.
          </p>
        </>
      ) : (
        <>
          <label>
            Route destination
            <select
              value={destination}
              disabled={busy || !ready}
              onChange={(event) => setDestination(event.target.value)}
            >
              <option value="">Choose a location</option>
              {locations.map((location) => (
                <option key={location.id} value={location.id}>
                  {location.name}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="auth-button"
            disabled={busy || !ready || !destination}
            onClick={() => void start()}
          >
            {busy ? 'Starting route…' : 'Start routing'}
          </button>
          <p className="upload-hint">
            Earn 1 point per 0.01 mile. Stop routing before uploading a photo at
            your destination.
          </p>
        </>
      )}
      {message && <p role="status">{message}</p>}
      {error && (
        <p role="alert" className="auth-error">
          {error}
        </p>
      )}
    </section>
  )
}
