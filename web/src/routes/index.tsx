import { useEffect, useRef, useState } from 'react'
import { Link, createFileRoute, useRouter } from '@tanstack/react-router'
import type * as Leaflet from 'leaflet'
import 'leaflet/dist/leaflet.css'
import markerIcon from 'leaflet/dist/images/marker-icon.png'
import markerIconRetina from 'leaflet/dist/images/marker-icon-2x.png'
import markerShadow from 'leaflet/dist/images/marker-shadow.png'
import BetterAuthHeader from '#/integrations/better-auth/header-user'
import { getLocations } from '#/lib/locations.functions'

import { authClient } from '#/lib/auth-client'
import { optimizePhoto } from '#/lib/optimize-photo'
import {
  startTrip,
  endTrip,
  getActiveTrip,
  recordTripPosition,
  getSubmissionReward,
} from '#/lib/trips.functions'
import { submitPhoto } from '#/lib/submissions.functions'
import { distanceMeters, SUBMISSION_RADIUS_METERS } from '#/lib/submissions'
import { followRoute } from '#/lib/route'
import type { LatLng } from '#/lib/route'

const BLACKSBURG: [number, number] = [37.2296, -80.4139]
// Public OSRM foot-routing server run by FOSSGIS (fair-use, no key).
const ROUTER = 'https://routing.openstreetmap.de/routed-foot/route/v1/foot'

let leaflet: Promise<typeof Leaflet> | undefined
function loadLeaflet() {
  return (leaflet ??= import('leaflet').then(async (L) => {
    // leaflet-rotate patches the global L, so expose it before loading.
    Object.assign(window, { L: L.default })
    await import('leaflet-rotate')
    // leaflet-rotate's popup autopan (from Leaflet 1.9.3) gives up while the
    // map is panning, e.g. from a marker's focus pan. Leaflet 1.9.4 stops that
    // pan first so the popup still moves into view; restore that behavior.
    const popup = L.Popup.prototype as unknown as {
      _adjustPan: (this: PrivatePopup) => void
    }
    const adjustPan = popup._adjustPan
    popup._adjustPan = function () {
      this._map?._panAnim?.stop()
      adjustPan.call(this)
    }
    return L
  }))
}
type PrivatePopup = { _map?: { _panAnim?: { stop: () => void } } }

type Location = ReturnType<typeof Route.useLoaderData>[number]
type RouteInfo = { name: string; meters: number; seconds: number }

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
  const [uploadMessage, setUploadMessage] = useState('')
  const [uploadError, setUploadError] = useState('')
  const [trip, setTrip] = useState<{
    id: string
    distance_meters: number
  } | null>(null)
  const tripRef = useRef(trip)
  const trackingQueue = useRef(Promise.resolve())
  const [tripBusy, setTripBusy] = useState(false)
  const trackFix = useRef<(fix: GeolocationPosition) => void>(() => {})
  const userId = session?.user.id
  useEffect(() => {
    let disposed = false
    tripRef.current = null
    setTrip(null)
    if (userId)
      void getActiveTrip()
        .then((active) => {
          if (!disposed) {
            tripRef.current = active
            setTrip(active)
          }
        })
        .catch(() =>
          setUploadError('Unable to load your trip. Refresh and try again.'),
        )
    return () => {
      disposed = true
    }
  }, [userId])

  const isCurrentTrip = (id: string) => tripRef.current?.id === id
  trackFix.current = (fix) => {
    const active = tripRef.current
    if (!active || uploading || tripBusy || fix.coords.accuracy > 100) return
    trackingQueue.current = trackingQueue.current.then(async () => {
      if (!isCurrentTrip(active.id)) return
      try {
        const updated = await recordTripPosition({
          data: {
            tripId: active.id,
            latitude: fix.coords.latitude,
            longitude: fix.coords.longitude,
            accuracy: fix.coords.accuracy,
          },
        })
        if (isCurrentTrip(updated.id)) {
          tripRef.current = updated
          setTrip(updated)
        }
      } catch (error) {
        setUploadError(
          error instanceof Error
            ? error.message
            : 'Unable to record trip mileage.',
        )
      }
    })
  }

  async function toggleTrip() {
    setTripBusy(true)
    setUploadError('')
    try {
      await trackingQueue.current
      if (tripRef.current) {
        await endTrip()
        tripRef.current = null
        setTrip(null)
      } else {
        const fresh = await new Promise<GeolocationPosition>(
          (resolve, reject) =>
            navigator.geolocation.getCurrentPosition(resolve, reject, {
              enableHighAccuracy: true,
              maximumAge: 0,
              timeout: 15_000,
            }),
        )
        const active = await startTrip({
          data: {
            latitude: fresh.coords.latitude,
            longitude: fresh.coords.longitude,
            accuracy: fresh.coords.accuracy,
          },
        })
        tripRef.current = active
        setTrip(active)
        setPosition(fresh)
        requestLocation.current?.()
      }
    } catch (error) {
      setUploadError(
        error instanceof Error ? error.message : 'Unable to update your trip.',
      )
    } finally {
      setTripBusy(false)
    }
  }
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

  const [reward, setReward] = useState<Awaited<
    ReturnType<typeof getSubmissionReward>
  > | null>(null)
  const [rewardError, setRewardError] = useState(false)
  const targetId = target?.id
  const tripId = trip?.id
  const recordedMeters = trip?.distance_meters
  useEffect(() => {
    let disposed = false
    setReward(null)
    setRewardError(false)
    if (tripId && targetId)
      void getSubmissionReward({ data: { tripId, locationId: targetId } })
        .then((value) => {
          if (!disposed) setReward(value)
        })
        .catch(() => {
          if (!disposed) setRewardError(true)
        })
    return () => {
      disposed = true
    }
  }, [tripId, targetId, recordedMeters])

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
      await trackingQueue.current
      if (tripRef.current) data.set('tripId', tripRef.current.id)
      setUploadState('uploading')
      const submitted = await submitPhoto({ data })
      await router.invalidate()
      setUploadMessage(
        `Photo submitted for ${location.name}. ${
          submitted.alreadyEarned
            ? '0 additional points: points for this trip and place have already been earned.'
            : `${submitted.points.toLocaleString('en-US')} points awaiting approval.`
        } Your photo is pending review.`,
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
  const requestLocation = useRef<(() => void) | null>(null)
  const clearRoute = useRef<(() => void) | null>(null)
  const [mapReady, setMapReady] = useState(false)
  const [locationMessage, setLocationMessage] = useState<string | null>(null)
  const [routeInfo, setRouteInfo] = useState<RouteInfo | null>(null)
  const [routeMessage, setRouteMessage] = useState('')

  useEffect(() => {
    const el = container.current
    if (!el) return
    let map: Leaflet.Map | undefined
    let watch: number | undefined
    let disposed = false
    let here: [number, number] | undefined
    let pendingRoute: Location | undefined
    let routeRequest = 0

    loadLeaflet().then((L) => {
      if (disposed) return
      map = L.map(el, {
        rotate: true,
        rotateControl: false,
        touchRotate: false,
        shiftKeyRotate: false,
      }).setView(BLACKSBURG, 13)
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap contributors',
        maxZoom: 19,
      }).addTo(map)

      let routeLine: ReturnType<typeof L.polyline> | undefined
      let active:
        { name: string; path: LatLng[]; secondsPerMeter: number } | undefined
      clearRoute.current = () => {
        routeRequest++
        pendingRoute = undefined
        active = undefined
        routeLine?.remove()
        routeLine = undefined
        map!.setBearing(0)
        setRouteInfo(null)
        setRouteMessage('')
      }
      // Trim the walked part, center on the user, and turn the route ahead up.
      function followActiveRoute() {
        if (!active || !here || !routeLine) return
        const { remaining, meters, bearing } = followRoute(active.path, here)
        active.path = remaining
        routeLine.setLatLngs(remaining)
        map!.setBearing(-bearing)
        map!.setView(here, map!.getZoom(), { animate: true })
        setRouteInfo({
          name: active.name,
          meters,
          seconds: meters * active.secondsPerMeter,
        })
      }
      async function drawRoute(
        from: [number, number],
        to: Location,
      ): Promise<void> {
        const request = ++routeRequest
        setRouteInfo(null)
        setRouteMessage(`Finding a walking route to ${to.name}…`)
        try {
          const response = await fetch(
            `${ROUTER}/${from[1]},${from[0]};${to.longitude},${to.latitude}?overview=full&geometries=geojson`,
          )
          const body = response.ok
            ? await response.json<{
                routes?: Array<{
                  geometry: GeoJSON.LineString
                  distance: number
                  duration: number
                }>
              }>()
            : undefined
          const route = body?.routes?.[0]
          if (!route) throw new Error()
          if (disposed || request !== routeRequest) return
          const path = route.geometry.coordinates.map(([lng, lat]): LatLng => [
            lat,
            lng,
          ])
          active = {
            name: to.name,
            path,
            secondsPerMeter: route.duration / (route.distance || 1),
          }
          routeLine?.remove()
          routeLine = L.polyline(path, {
            color: '#2563eb',
            weight: 5,
            opacity: 0.8,
          }).addTo(map!)
          map!.setZoom(Math.max(map!.getZoom(), 17), { animate: false })
          setRouteMessage('')
          followActiveRoute()
        } catch {
          if (disposed || request !== routeRequest) return
          setRouteMessage(
            'Unable to find a route right now. Check your connection and try again.',
          )
        }
      }
      function routeTo(location: Location) {
        map!.closePopup()
        if (here) return void drawRoute(here, location)
        pendingRoute = location
        requestLocation.current?.()
      }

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
        const directions = document.createElement('button')
        directions.type = 'button'
        directions.className = 'map-directions-button'
        directions.textContent = 'Directions'
        directions.addEventListener('click', () => routeTo(location))
        popup.appendChild(directions)
        L.marker([location.latitude, location.longitude], { icon })
          .addTo(map)
          .bindTooltip(() => {
            const label = document.createElement('span')
            label.textContent = location.name
            return label
          })
          .bindPopup(popup)
      }
      if (locations.length) {
        map.fitBounds(
          L.latLngBounds(
            locations.map((location) => [
              location.latitude,
              location.longitude,
            ]),
          ),
          { padding: [40, 40], maxZoom: 14 },
        )
      }

      let marker: ReturnType<typeof L.circleMarker> | undefined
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
            here = [coords.latitude, coords.longitude]
            if (!marker) {
              marker = L.circleMarker(here, {
                radius: 8,
                color: '#fff',
                weight: 2,
                fillColor: '#2563eb',
                fillOpacity: 1,
              })
                .addTo(map!)
                .bindTooltip('You are here')
            } else {
              marker.setLatLng(here)
            }
            if (pendingRoute) {
              void drawRoute(here, pendingRoute)
              pendingRoute = undefined
              centered = true
            }
            followActiveRoute()
            if (!centered) {
              map!.setView(here, 15)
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
      clearRoute.current = null
      if (watch !== undefined) navigator.geolocation.clearWatch(watch)
      map?.remove()
    }
  }, [locations])

  return (
    <>
      <div ref={container} className="h-dvh w-full" />
      <nav aria-label="Account" className="map-account">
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
          <div className="map-upload">
            <button
              type="button"
              className="map-location-button"
              disabled={tripBusy || uploading}
              onClick={() => void toggleTrip()}
            >
              {tripBusy ? 'Updating trip…' : trip ? 'End trip' : 'Start trip'}
            </button>
            <p>
              {trip
                ? `Trip: ${(trip.distance_meters / 1609.344).toFixed(2)} miles recorded.`
                : 'Start a trip before traveling to earn points.'}
            </p>
            <p>
              Earn 100 points per mile after your photo is accepted. Keep this
              page open and location access on while traveling.
            </p>
          </div>
        )}
        {target && (
          <div className="map-upload">
            {nearby.length > 1 ? (
              <label>
                Nearby marker
                <select
                  value={target.id}
                  disabled={uploading || tripBusy}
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
                <p role="status">
                  {!trip
                    ? '0 points: start a trip before traveling to record mileage.'
                    : rewardError
                      ? 'Point estimate unavailable. Your submission will confirm its points.'
                      : !reward
                        ? 'Calculating points…'
                        : reward.alreadyEarned
                          ? '0 additional points: already earned for this trip and place.'
                          : `Estimated ${reward.points.toLocaleString('en-US')} points after approval.`}
                </p>
                <button
                  type="button"
                  className="auth-button"
                  disabled={uploading || tripBusy}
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
                  disabled={uploading || tripBusy}
                  onChange={(event) => {
                    const photo = event.target.files?.[0]
                    event.target.value = ''
                    if (photo) void upload(photo)
                  }}
                />
                <p className="upload-hint">
                  JPEG, PNG or WebP · up to 20 MB · compressed before upload
                </p>
              </>
            ) : (
              <Link to="/login" className="upload-signin">
                Sign in to upload a photo
              </Link>
            )}
          </div>
        )}
        {(routeInfo || routeMessage) && (
          <div className="map-route" role="status">
            {routeInfo ? (
              <p>
                Walking to <strong>{routeInfo.name}</strong> ·{' '}
                {(routeInfo.meters / 1609.344).toFixed(1)} mi ·{' '}
                {Math.max(1, Math.round(routeInfo.seconds / 60))} min
              </p>
            ) : (
              <p>{routeMessage}</p>
            )}
            <button type="button" onClick={() => clearRoute.current?.()}>
              Clear route
            </button>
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
