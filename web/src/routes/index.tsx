import { useEffect, useRef, useState } from 'react'
import { Link, createFileRoute, useRouter } from '@tanstack/react-router'
import type * as Leaflet from 'leaflet'
import type { CircleMarker, Map as LeafletMap, Polyline } from 'leaflet'
import 'leaflet/dist/leaflet.css'
import markerIcon from 'leaflet/dist/images/marker-icon.png'
import markerIconRetina from 'leaflet/dist/images/marker-icon-2x.png'
import markerShadow from 'leaflet/dist/images/marker-shadow.png'
import RouteTracker from '#/components/route-tracker'
import BetterAuthHeader from '#/integrations/better-auth/header-user'
import { getLocations } from '#/lib/locations.functions'
import { fetchWalkingRoute, formatDistance, guidance } from '#/lib/navigation'
import type { LatLng, WalkingRoute } from '#/lib/navigation'

import { authClient } from '#/lib/auth-client'
import { optimizePhoto } from '#/lib/optimize-photo'
import { submitPhoto } from '#/lib/submissions.functions'
import { distanceMeters, SUBMISSION_RADIUS_METERS } from '#/lib/submissions'

const BLACKSBURG: [number, number] = [37.2296, -80.4139]

export const Route = createFileRoute('/')({
  loader: () => getLocations(),
  component: Home,
})

function Home() {
  const locations = Route.useLoaderData()
  const router = useRouter()
  const { data: session } = authClient.useSession()
  const photoInput = useRef<HTMLInputElement>(null)
  const [position, setPosition] = useState<GeolocationPosition | null>(null)
  const [uploadState, setUploadState] = useState<
    'preparing' | 'uploading' | null
  >(null)
  const uploading = uploadState !== null
  const [completedRoutes, setCompletedRoutes] = useState<
    Record<number, string>
  >({})
  const [routingTo, setRoutingTo] = useState<number | null>(null)
  const [uploadMessage, setUploadMessage] = useState('')
  const [uploadError, setUploadError] = useState('')
  const nearby = position
    ? locations.filter(
        (location) =>
          distanceMeters(
            position.coords.latitude,
            position.coords.longitude,
            location.latitude,
            location.longitude,
          ) <= SUBMISSION_RADIUS_METERS,
      )
    : []
  const [selectedLocationId, setSelectedLocationId] = useState<number | null>(
    null,
  )
  const target =
    nearby.find((location) => location.id === selectedLocationId) ??
    nearby.find((_, index) => index === 0)

  useEffect(() => {
    if (!position) return
    const timeout = window.setTimeout(
      () => setPosition(null),
      Math.max(0, position.timestamp + 30_000 - Date.now()),
    )
    return () => window.clearTimeout(timeout)
  }, [position])

  async function upload(photo: File) {
    if (!target) return
    const location = target
    setUploadError('')
    setUploadMessage('')
    setUploadState('preparing')
    try {
      const optimized = await optimizePhoto(photo)
      // Recheck at upload time: a user may walk away while choosing a photo.
      const fresh = await new Promise<GeolocationPosition>((resolve, reject) =>
        navigator.geolocation.getCurrentPosition(resolve, reject, {
          enableHighAccuracy: true,
          maximumAge: 0,
          timeout: 15_000,
        }),
      )
      setPosition(fresh)
      if (
        distanceMeters(
          fresh.coords.latitude,
          fresh.coords.longitude,
          location.latitude,
          location.longitude,
        ) > SUBMISSION_RADIUS_METERS
      ) {
        throw new Error('Move within 100 feet of this marker and try again.')
      }
      const data = new FormData()
      data.set('locationId', String(location.id))
      data.set('latitude', String(fresh.coords.latitude))
      data.set('longitude', String(fresh.coords.longitude))
      data.set('accuracy', String(fresh.coords.accuracy))
      data.set('photo', optimized)
      if (completedRoutes[location.id])
        data.set('routeId', completedRoutes[location.id])
      setUploadState('uploading')
      await submitPhoto({ data })
      await router.invalidate()
      setUploadMessage(
        `Photo submitted for ${location.name}. It is pending review.`,
      )
    } catch (error) {
      setUploadError(
        error instanceof Error
          ? error.message
          : 'Unable to upload. Check location access and your connection, then try again.',
      )
    } finally {
      setUploadState(null)
    }
  }

  const container = useRef<HTMLDivElement>(null)
  const mapRef = useRef<LeafletMap | null>(null)
  const leaflet = useRef<typeof Leaflet | null>(null)
  const userMarker = useRef<CircleMarker | null>(null)
  const requestLocation = useRef<(() => void) | null>(null)
  const [mapReady, setMapReady] = useState(false)
  const [locationMessage, setLocationMessage] = useState<string | null>(null)

  function showUser(here: LatLng) {
    const L = leaflet.current
    if (!L || !mapRef.current) return
    if (userMarker.current) userMarker.current.setLatLng(here)
    else
      userMarker.current = L.circleMarker(here, {
        radius: 8,
        color: '#fff',
        weight: 2,
        fillColor: '#2563eb',
        fillOpacity: 1,
      })
        .addTo(mapRef.current)
        .bindTooltip('You are here')
  }

  // Turn-by-turn walking guidance while a route is being tracked.
  const destination = locations.find((location) => location.id === routingTo)
  const [walk, setWalk] = useState<{ to: number; route: WalkingRoute } | null>(
    null,
  )
  const [walkError, setWalkError] = useState('')
  const fetchedAt = useRef(0)
  const walkRequest = useRef(0)
  const routingRef = useRef(routingTo)
  routingRef.current = routingTo
  const here: LatLng | null = position
    ? [position.coords.latitude, position.coords.longitude]
    : null
  const route = destination && walk?.to === destination.id ? walk.route : null
  const guide = route && here ? guidance(route, here) : null
  const navigating = Boolean(route && mapReady)
  // Unwrap the angle so 359° → 1° turns 2°, not a full spin.
  const turn = useRef(0)
  if (guide && guide.remaining > 10) {
    const delta = ((((-guide.heading - turn.current) % 360) + 540) % 360) - 180
    turn.current += delta
  }

  useEffect(() => {
    if (!destination || !here) return
    // Reroute at most every 15 s, and only on a trustworthy off-route fix.
    if (Date.now() - fetchedAt.current < 15_000) return
    if (
      route &&
      (position!.coords.accuracy > 50 || guidance(route, here).offRoute < 40)
    )
      return
    fetchedAt.current = Date.now()
    const to = destination.id
    // Only the newest request may apply, so a slow older response can't
    // replace fresher directions.
    const request = ++walkRequest.current
    const current = () =>
      routingRef.current === to && walkRequest.current === request
    fetchWalkingRoute(here, [destination.latitude, destination.longitude])
      .then((next) => {
        if (!current()) return
        setWalk({ to, route: next })
        setWalkError('')
      })
      .catch(() => {
        if (current())
          setWalkError('Walking directions are unavailable. Retrying…')
      })
  }, [destination, position, route])

  useEffect(() => {
    if (routingTo === null) {
      setWalk(null)
      setWalkError('')
      fetchedAt.current = 0
    }
  }, [routingTo])

  useEffect(() => {
    const map = mapRef.current
    const L = leaflet.current
    if (!navigating || !map || !L || !route) return
    const line: Polyline = L.polyline(route.path, {
      color: '#2563eb',
      weight: 7,
      opacity: 0.85,
    }).addTo(map)
    return () => {
      line.remove()
    }
  }, [navigating, route])

  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    // Rotated container breaks drag/zoom math, so lock the camera while guiding.
    const handlers = [
      map.dragging,
      map.touchZoom,
      map.doubleClickZoom,
      map.scrollWheelZoom,
      map.boxZoom,
      map.keyboard,
    ]
    handlers.forEach((handler) =>
      navigating ? handler.disable() : handler.enable(),
    )
    map.invalidateSize()
    if (!navigating) turn.current = 0
  }, [navigating])

  useEffect(() => {
    if (!navigating || !here) return
    showUser(here)
    mapRef.current?.setView(here, 18)
  }, [navigating, position])

  useEffect(() => {
    const el = container.current
    if (!el) return
    let map: LeafletMap | undefined
    let watch: number | undefined
    let disposed = false

    import('leaflet').then((L) => {
      if (disposed) return
      map = L.map(el).setView(BLACKSBURG, 13)
      mapRef.current = map
      leaflet.current = L
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap contributors',
        maxZoom: 19,
      }).addTo(map)

      requestLocation.current = () => {
        if (!window.isSecureContext) {
          setLocationMessage('Your location requires HTTPS or localhost.')
          return
        }
        if (!('geolocation' in navigator)) {
          setLocationMessage('This browser does not support your location.')
          return
        }
        if (watch !== undefined) navigator.geolocation.clearWatch(watch)
        let centered = false
        setLocationMessage('Finding your location…')
        watch = navigator.geolocation.watchPosition(
          (fix) => {
            const { coords } = fix
            if (disposed) return
            setLocationMessage(null)
            setPosition(fix)
            const point: LatLng = [coords.latitude, coords.longitude]
            showUser(point)
            if (!centered) {
              map!.setView(point, 15)
              centered = true
            }
          },
          (err) => {
            if (disposed) return
            setPosition(null)
            const messages: Record<number, string> = {
              1: 'Location access is blocked by your browser or device. Enable location access in both settings, then try again.',
              2: 'Your device could not determine your location. Check that location services are enabled.',
              3: 'Finding your location took too long. Your device will keep trying.',
            }
            setLocationMessage(
              messages[err.code] ?? 'Your location is unavailable.',
            )
          },
          { enableHighAccuracy: true, maximumAge: 0, timeout: 15_000 },
        )
      }
      setMapReady(true)
    })

    return () => {
      disposed = true
      requestLocation.current = null
      mapRef.current = null
      userMarker.current = null
      if (watch !== undefined) navigator.geolocation.clearWatch(watch)
      map?.remove()
    }
  }, [])

  // Markers get their own layer so refreshed locations don't rebuild the map,
  // which would drop the GPS watch and the navigation route line.
  const fitted = useRef(false)
  useEffect(() => {
    const map = mapRef.current
    const L = leaflet.current
    if (!mapReady || !map || !L) return
    const layer = L.layerGroup().addTo(map)
    const icon = L.icon({
      iconUrl: markerIcon,
      iconRetinaUrl: markerIconRetina,
      shadowUrl: markerShadow,
      iconSize: [25, 41],
      iconAnchor: [12, 41],
      popupAnchor: [1, -34],
      shadowSize: [41, 41],
    })
    for (const location of locations) {
      const popup = document.createElement('div')
      const title = document.createElement('strong')
      title.textContent = location.name
      popup.appendChild(title)
      if (location.description) {
        const description = document.createElement('p')
        description.textContent = location.description
        popup.appendChild(description)
      }
      L.marker([location.latitude, location.longitude], { icon })
        .addTo(layer)
        .bindTooltip(() => {
          const label = document.createElement('span')
          label.textContent = location.name
          return label
        })
        .bindPopup(popup)
    }
    if (locations.length && !fitted.current) {
      fitted.current = true
      map.fitBounds(
        L.latLngBounds(
          locations.map((location) => [location.latitude, location.longitude]),
        ),
        { padding: [40, 40], maxZoom: 14 },
      )
    }
    return () => {
      layer.remove()
    }
  }, [locations, mapReady])

  return (
    <>
      <div className="fixed inset-0 overflow-hidden">
        <div
          ref={container}
          className={navigating ? 'map-navigating' : 'h-full w-full'}
          style={
            navigating
              ? {
                  transform: `translate(-50%, -50%) rotate(${turn.current}deg)`,
                }
              : undefined
          }
        />
      </div>
      {navigating && <div className="nav-puck" aria-hidden="true" />}
      {destination && (route || walkError) && (
        <div className="nav-banner" role="status" aria-live="polite">
          {guide ? (
            <>
              <p className="nav-next">
                {guide.remaining < 30
                  ? `Arriving at ${destination.name}`
                  : guide.offRoute > 40
                    ? 'Rerouting…'
                    : `${formatDistance(guide.toNext)} · ${guide.next}`}
              </p>
              <p>
                {formatDistance(guide.remaining)} ·{' '}
                {Math.max(1, Math.round(guide.remaining / 1.4 / 60))} min to{' '}
                {destination.name}
              </p>
            </>
          ) : (
            <p className="nav-next">{walkError || 'Waiting for GPS…'}</p>
          )}
          {navigating && (
            <p className="nav-credit">
              © OpenStreetMap contributors · Routing by FOSSGIS OSRM
            </p>
          )}
        </div>
      )}
      <nav aria-label="Account" className="map-account">
        <Link to="/leaderboard">Leaderboard</Link>
        <Link to="/gallery" search={{ page: 1 }}>
          Browse accepted images
        </Link>
        <BetterAuthHeader />
      </nav>
      <div className="map-location-status">
        <button
          type="button"
          className="map-location-button"
          disabled={!mapReady}
          onClick={() => requestLocation.current?.()}
        >
          Use my location
        </button>
        {session && (
          <RouteTracker
            key={session.user.id}
            userId={session.user.id}
            locations={locations}
            onPosition={setPosition}
            onChange={(completed, active) => {
              setCompletedRoutes(completed)
              setRoutingTo(active)
              if (active !== null) setSelectedLocationId(active)
            }}
          />
        )}
        {target && (
          <div className="map-upload">
            {nearby.length > 1 ? (
              <label>
                Nearby marker
                <select
                  value={target.id}
                  disabled={uploading}
                  onChange={(event) =>
                    setSelectedLocationId(Number(event.target.value))
                  }
                >
                  {nearby.map((location) => (
                    <option key={location.id} value={location.id}>
                      {location.name}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <p>
                <strong>{target.name}</strong>
              </p>
            )}
            <p>You’re within 100 feet. Submit a photo of this location.</p>
            {session ? (
              <>
                <button
                  type="button"
                  className="auth-button"
                  disabled={uploading || routingTo === target.id}
                  onClick={() => photoInput.current?.click()}
                >
                  {uploadState === 'preparing'
                    ? 'Preparing photo…'
                    : uploadState === 'uploading'
                      ? 'Uploading photo…'
                      : 'Upload a photo'}
                </button>
                <input
                  ref={photoInput}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  aria-label={`Photo of ${target.name}`}
                  className="sr-only"
                  tabIndex={-1}
                  disabled={uploading}
                  onChange={(event) => {
                    const photo = event.target.files?.[0]
                    event.target.value = ''
                    if (photo) void upload(photo)
                  }}
                />
                <p className="upload-hint">
                  {routingTo === target.id && 'Stop routing before uploading. '}
                  JPEG, PNG or WebP · up to 20 MB · compressed before upload.
                  Accepted photos appear in the public gallery.
                </p>
              </>
            ) : (
              <Link to="/login" className="upload-signin">
                Sign in to upload a photo
              </Link>
            )}
          </div>
        )}
        {uploadError && (
          <p role="alert" className="auth-error">
            {uploadError}
          </p>
        )}
        {uploadMessage && (
          <p role="status">
            {uploadMessage} <Link to="/account">View submissions</Link>
          </p>
        )}
        {locationMessage && (
          <div role="status">
            <p>{locationMessage}</p>
            <p>You can still explore the location markers.</p>
          </div>
        )}
      </div>
    </>
  )
}
