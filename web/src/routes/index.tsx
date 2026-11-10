import { useEffect, useRef, useState } from 'react'
import { Link, createFileRoute, useRouter } from '@tanstack/react-router'
import type * as Leaflet from 'leaflet'
import {
  Bell,
  CircleHelp,
  CircleUser,
  LayoutGrid,
  LocateFixed,
  Trophy,
  Users,
  X,
} from 'lucide-react'
import 'leaflet/dist/leaflet.css'
import { getLocations } from '#/lib/locations.functions'
import { COMPENSATION_LABELS } from '#/lib/compensation'

import { authClient } from '#/lib/auth-client'
import { optimizePhoto } from '#/lib/optimize-photo'
import {
  getCurrentPosition,
  getRoutingPosition,
  needsArrivalAccuracy,
} from '#/lib/geolocation'
import {
  startTrip,
  endTrip,
  getActiveTrip,
  getEarnedLocationIds,
  recordTripPosition,
  getSubmissionReward,
} from '#/lib/trips.functions'
import { estimatePoints } from '#/lib/trips'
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

const EARNED_MESSAGE = 'Points already earned at this location'

function formatPoints(points: number) {
  return `${points.toLocaleString('en-US')} ${points === 1 ? 'point' : 'points'}`
}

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
  // The marker the open file picker is for. GPS can drop while it's open.
  const photoLocation = useRef<Location | null>(null)
  const [position, setPosition] = useState<GeolocationPosition | null>(null)
  const [uploadState, setUploadState] = useState<
    'preparing' | 'uploading' | null
  >(null)
  const uploading = uploadState !== null
  const [uploadMessage, setUploadMessage] = useState('')
  const [uploadError, setUploadError] = useState('')
  const [trip, setTrip] =
    useState<Awaited<ReturnType<typeof getActiveTrip>>>(null)
  const tripRef = useRef(trip)
  const trackingQueue = useRef(Promise.resolve())
  const [tripBusy, setTripBusy] = useState(false)
  const [tripLoading, setTripLoading] = useState(true)
  const trackFix = useRef<(fix: GeolocationPosition) => void>(() => {})
  const earnedLocations = useRef(new Set<number>())
  const userId = session?.user.id
  useEffect(() => {
    let disposed = false
    earnedLocations.current = new Set()
    if (userId)
      void getEarnedLocationIds()
        .then((ids) => {
          if (disposed) return
          earnedLocations.current = new Set(ids)
          refreshEstimate.current?.()
        })
        .catch(() => {})
    tripRef.current = null
    setTrip(null)
    setTripLoading(Boolean(userId))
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
        .finally(() => {
          if (!disposed) setTripLoading(false)
        })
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

  const quotedOrigin = useRef<{
    locationId: number
    fix: GeolocationPosition
  } | null>(null)

  async function beginTrip(destination: Location) {
    setTripBusy(true)
    setUploadError('')
    setUploadMessage('')
    try {
      await trackingQueue.current
      const origin = quotedOrigin.current
      const fresh = await getRoutingPosition(
        origin && origin.locationId === destination.id ? origin.fix : position,
      )
      const active = await startTrip({
        data: {
          locationId: destination.id,
          latitude: fresh.coords.latitude,
          longitude: fresh.coords.longitude,
          accuracy: fresh.coords.accuracy,
        },
      })
      tripRef.current = active
      setTrip(active)
      setPosition(fresh)
      setEstimate(
        active.quote.alreadyEarned
          ? EARNED_MESSAGE
          : `${formatPoints(active.quote.points)} after approval`,
      )
      refreshEstimate.current?.()
      routeToRef.current?.(destination, fresh)
    } catch (error) {
      setUploadError(
        error instanceof Error ? error.message : 'Unable to update your trip.',
      )
    } finally {
      setTripBusy(false)
    }
  }

  async function cancelTrip() {
    setTripBusy(true)
    setUploadError('')
    setUploadMessage('')
    try {
      await trackingQueue.current
      await endTrip()
      tripRef.current = null
      setTrip(null)
      clearRoute.current?.()
      setUploadMessage('Trip canceled.')
    } catch (error) {
      setUploadError(
        error instanceof Error
          ? error.message
          : 'Unable to cancel your trip. Try again.',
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
  // Away from every marker, the trip card shows the destination's reward.
  const rewardLocationId = target?.id ?? trip?.destination_id
  const tripId = trip?.id
  useEffect(() => {
    let disposed = false
    setReward(null)
    setRewardError(false)
    if (tripId && rewardLocationId)
      void getSubmissionReward({
        data: { tripId, locationId: rewardLocationId },
      })
        .then((value) => {
          if (!disposed) setReward(value)
        })
        .catch(() => {
          if (!disposed) setRewardError(true)
        })
    return () => {
      disposed = true
    }
  }, [tripId, rewardLocationId, tripBusy])

  useEffect(() => {
    if (!position) return
    const timeout = window.setTimeout(
      () => setPosition(null),
      Math.max(0, position.timestamp + 30_000 - Date.now()),
    )
    return () => window.clearTimeout(timeout)
  }, [position])

  async function upload(photo: File, location: Location) {
    setUploadError('')
    setUploadMessage('')
    setUploadState('preparing')
    try {
      const optimized = await optimizePhoto(photo)
      // Recheck at upload time: a user may walk away while choosing a photo.
      const fresh = await getCurrentPosition()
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
      setSelectedLocation((selected: Location | null) =>
        selected?.id === location.id ? null : selected,
      )
      if (!tripRef.current) clearRoute.current?.()
      await router.invalidate()
      setUploadMessage(
        submitted.tooFast
          ? 'Photo submitted. No points: you arrived faster than walking or biking pace.'
          : submitted.alreadyEarned
            ? 'Photo submitted. No new points.'
            : `Photo submitted. ${formatPoints(submitted.points)} pending approval.`,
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
  const recenter = useRef<(() => void) | null>(null)
  const [isFollowing, setIsFollowing] = useState(true)
  const [locationMessage, setLocationMessage] = useState<string | null>(null)
  const [routeInfo, setRouteInfo] = useState<RouteInfo | null>(null)
  const [routeMessage, setRouteMessage] = useState('')
  const [selectedLocation, setSelectedLocation] = useState<Location | null>(
    null,
  )
  const [estimate, setEstimate] = useState('')
  const infoDialog = useRef<HTMLDialogElement>(null)
  // True until the user asks to share location from the intro.
  const [askLocation, setAskLocation] = useState(false)
  const routeToRef = useRef<
    ((location: Location, fix?: GeolocationPosition) => void) | null
  >(null)
  const refreshEstimate = useRef<(() => void) | null>(null)
  const syncTripRoute = useRef<(() => void) | null>(null)

  useEffect(() => {
    const el = container.current
    if (!el) return
    let map: Leaflet.Map | undefined
    let watch: number | undefined
    let disposed = false
    let here: [number, number] | undefined
    let pendingRoute: Location | undefined
    let destination: Location | undefined
    let highAccuracy = false
    let lastFix: GeolocationPosition | undefined
    let routeRequest = 0
    let estimateRequest = 0
    let following = true
    let centered = false
    function setFollowing(value: boolean) {
      following = value
      setIsFollowing(value)
    }
    setFollowing(true)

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
      // Programmatic follow updates keep the zoom unchanged. User pans or
      // zooms pause the camera until they choose Recenter.
      map.on('dragstart zoomstart', () => {
        setFollowing(false)
      })
      map.on('keydown', (event: Leaflet.LeafletKeyboardEvent) => {
        if (event.originalEvent.key.startsWith('Arrow')) setFollowing(false)
      })

      let routeLine: ReturnType<typeof L.polyline> | undefined
      let active:
        { name: string; path: LatLng[]; secondsPerMeter: number } | undefined
      clearRoute.current = () => {
        routeRequest++
        pendingRoute = undefined
        destination = undefined
        if (highAccuracy) {
          highAccuracy = false
          requestLocation.current?.()
        }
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
        if (following) {
          map!.setBearing(-bearing)
          map!.setView(here, map!.getZoom(), { animate: true })
        }
        setRouteInfo({
          name: active.name,
          meters,
          seconds: meters * active.secondsPerMeter,
        })
      }
      recenter.current = () => {
        if (!here) return
        map!.stop()
        map!.setView(here, Math.max(map!.getZoom(), active ? 17 : 15), {
          animate: false,
        })
        setFollowing(true)
        centered = true
        followActiveRoute()
      }
      async function drawRoute(
        from: [number, number],
        to: Location,
      ): Promise<void> {
        const request = ++routeRequest
        setRouteInfo(null)
        setRouteMessage('Finding a route…')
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
            color: '#e5751f',
            weight: 5,
            opacity: 0.8,
          }).addTo(map!)
          setRouteMessage('')
          followActiveRoute()
        } catch {
          if (disposed || request !== routeRequest) return
          setRouteMessage(
            'Unable to find a route right now. Check your connection and try again.',
          )
        }
      }
      function routeTo(location: Location, fix?: GeolocationPosition) {
        destination = location
        map!.setZoom(Math.max(map!.getZoom(), 17), { animate: false })
        setFollowing(true)
        if (fix) {
          lastFix = fix
          here = [fix.coords.latitude, fix.coords.longitude]
        }
        const nextAccuracy = Boolean(
          lastFix && needsArrivalAccuracy(lastFix, location),
        )
        if (nextAccuracy !== highAccuracy) {
          highAccuracy = nextAccuracy
          requestLocation.current?.()
        }
        map!.closePopup()
        if (here) return void drawRoute(here, location)
        pendingRoute = location
        setRouteMessage('Finding your location…')
        requestLocation.current?.()
      }
      routeToRef.current = routeTo
      syncTripRoute.current = () => {
        const tripDestination = locations.find(
          (location) => location.id === tripRef.current?.destination_id,
        )
        if (tripDestination) {
          if (destination?.id !== tripDestination.id) routeTo(tripDestination)
        } else if (!tripRef.current) {
          clearRoute.current?.()
        }
      }
      async function showEstimate(location: Location) {
        const request = ++estimateRequest
        const fix = lastFix
        if (earnedLocations.current.has(location.id)) {
          setEstimate(EARNED_MESSAGE)
          return
        }
        setEstimate('Loading points…')
        try {
          const activeTrip = tripRef.current
          if (activeTrip) {
            const quote = await getSubmissionReward({
              data: { tripId: activeTrip.id, locationId: location.id },
            })
            if (request !== estimateRequest) return
            if (quote.quoted) {
              setEstimate(
                quote.alreadyEarned
                  ? EARNED_MESSAGE
                  : `${formatPoints(quote.points)} after approval`,
              )
              return
            }
          }
          if (!fix) {
            setEstimate('Finding your location…')
            return
          }
          quotedOrigin.current = { locationId: location.id, fix }
          const meters = distanceMeters(
            fix.coords.latitude,
            fix.coords.longitude,
            location.latitude,
            location.longitude,
          )
          setEstimate(
            `${formatPoints(estimatePoints(meters))} when you start this destination`,
          )
        } catch {
          if (request === estimateRequest)
            setEstimate('Point quote unavailable.')
        }
      }

      const icon = L.divIcon({
        className: 'map-pin',
        html: '<svg width="28" height="40" viewBox="0 0 28 40" aria-hidden="true"><path fill="#861f41" stroke="#fff" stroke-width="2" d="M14 1C6.8 1 1 6.8 1 14c0 9.8 13 25 13 25s13-15.2 13-25C27 6.8 21.2 1 14 1Z"/><circle cx="14" cy="14" r="5" fill="#e5751f"/></svg>',
        iconSize: [28, 40],
        iconAnchor: [14, 40],
        popupAnchor: [0, -36],
        tooltipAnchor: [14, -20],
      })
      for (const location of locations) {
        L.marker([location.latitude, location.longitude], { icon })
          .addTo(map)

          .bindTooltip(() => {
            const tooltip = document.createElement('div')

            // Location name
            const name = document.createElement('strong')
            name.textContent = location.name
            tooltip.appendChild(name)

            // Location address (if available)
            if (location.address) {
              const address = document.createElement('div')
              address.textContent = location.address
              address.style.marginTop = '4px'
              tooltip.appendChild(address)
            }

            // Location type (if available)
            if (location.type) {
              const type = document.createElement('div')

              // Format values such as "historic_site" as "Historic Site".
              const formattedType = location.type
                .replace(/[_-]/g, ' ')
                .replace(/\b\w/g, (character) => character.toUpperCase())

              type.textContent = `Type: ${formattedType}`
              type.style.marginTop = '4px'
              tooltip.appendChild(type)
            }

            return tooltip
          })

          .on('click', () => {
            setSelectedLocation(location)
            refreshEstimate.current = () => void showEstimate(location)
            refreshEstimate.current()
          })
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
        setFollowing(true)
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
        setLocationMessage('Finding your location…')
        watch = navigator.geolocation.watchPosition(
          (fix) => {
            const { coords } = fix
            if (disposed) return
            lastFix = fix
            setLocationMessage(null)
            setPosition(fix)
            trackFix.current(fix)
            here = [coords.latitude, coords.longitude]
            if (!marker) {
              marker = L.circleMarker(here, {
                radius: 8,
                color: '#fff',
                weight: 2,
                fillColor: '#e5751f',
                fillOpacity: 1,
              })
                .addTo(map!)
                .bindTooltip('You are here')
              refreshEstimate.current?.()
            } else {
              marker.setLatLng(here)
            }
            if (pendingRoute) {
              void drawRoute(here, pendingRoute)
              pendingRoute = undefined
              centered = true
            }
            followActiveRoute()
            if (!active && following) {
              map!.setView(here, centered ? map!.getZoom() : 15, {
                animate: false,
              })
              setFollowing(true)
            }
            centered = true
            if (
              destination &&
              !highAccuracy &&
              needsArrivalAccuracy(fix, destination)
            ) {
              highAccuracy = true
              requestLocation.current?.()
            }
          },
          (err) => {
            if (disposed) return
            if (err.code === 1) setPosition(null)
            const messages: Record<number, string> = {
              1: 'Location access is blocked by your browser or device. Enable location access in both settings, then try again.',
              2: 'Your device could not determine your location. Check that location services are enabled.',
              3: 'Finding your location took too long. Your device will keep trying.',
            }
            setLocationMessage(
              messages[err.code] ?? 'Your location is unavailable.',
            )
          },
          {
            enableHighAccuracy: highAccuracy,
            maximumAge: highAccuracy ? 0 : 30_000,
            timeout: 15_000,
          },
        )
      }
      // First visit: explain the app before the browser's location prompt.
      // Older browsers lack the Permissions API; they just prompt as before.
      void Promise.resolve()
        .then(() => navigator.permissions.query({ name: 'geolocation' }))
        .then(
          (status) => status.state,
          () => 'unknown',
        )
        .then((state) => {
          if (disposed) return
          if (state !== 'prompt') return requestLocation.current?.()
          setAskLocation(true)
          infoDialog.current?.showModal()
        })
      syncTripRoute.current()
    })

    return () => {
      disposed = true
      requestLocation.current = null
      clearRoute.current = null
      recenter.current = null
      routeToRef.current = null
      refreshEstimate.current = null
      syncTripRoute.current = null
      if (watch !== undefined) navigator.geolocation.clearWatch(watch)
      map?.remove()
    }
  }, [locations])

  useEffect(() => {
    syncTripRoute.current?.()
  }, [trip?.id, trip?.destination_id])

  useEffect(() => {
    refreshEstimate.current?.()
  }, [tripId])

  const tripDestination = locations.find(
    (location) => location.id === trip?.destination_id,
  )
  const rewardText = !trip
    ? '0 points without a trip'
    : rewardError
      ? 'Points confirmed after upload'
      : !reward
        ? 'Calculating points…'
        : !reward.quoted
          ? '0 points — destination was not started'
          : reward.alreadyEarned
            ? EARNED_MESSAGE
            : `${formatPoints(reward.points)} after approval`

  return (
    <>
      <div ref={container} className="h-dvh w-full" />
      {position && !isFollowing && (
        <button
          type="button"
          className="map-recenter map-icon-button"
          aria-label="Recenter on your location"
          title="Recenter on your location"
          onClick={() => recenter.current?.()}
        >
          <LocateFixed size={20} aria-hidden="true" />
        </button>
      )}
      <nav aria-label="Account" className="map-account account-menu">
        <button
          type="button"
          className="map-icon-button"
          aria-label="How it works"
          title="How it works"
          onClick={() => infoDialog.current?.showModal()}
        >
          <CircleHelp size={20} aria-hidden="true" />
        </button>
        <Link
          to="/leaderboard"
          className="map-icon-button"
          aria-label="Leaderboard"
          title="Leaderboard"
        >
          <Trophy size={20} aria-hidden="true" />
        </Link>
        <Link
          to="/gallery"
          search={{ page: 1 }}
          className="map-icon-button"
          aria-label="Browse accepted images"
          title="Browse accepted images"
        >
          <LayoutGrid size={20} aria-hidden="true" />
        </Link>
        {session && (
          <>
            <Link
              to="/friends"
              search={{ q: '' }}
              className="map-icon-button"
              aria-label="Friends"
              title="Friends"
            >
              <Users size={20} aria-hidden="true" />
            </Link>
            <Link
              to="/notifications"
              className="map-icon-button"
              aria-label="Notifications"
              title="Notifications"
            >
              <Bell size={20} aria-hidden="true" />
            </Link>
          </>
        )}
        {session ? (
          <Link
            to="/account"
            className="map-account-link"
            aria-label={`Account: ${session.user.name}`}
            title={`Account: ${session.user.name}`}
          >
            <CircleUser size={20} aria-hidden="true" />
            <span aria-hidden="true">{session.user.name}</span>
          </Link>
        ) : (
          <Link to="/login">Sign in</Link>
        )}
      </nav>
      <div className="map-location-status">
        {selectedLocation &&
          selectedLocation.id !== target?.id &&
          selectedLocation.id !== tripDestination?.id && (
            <div className="map-upload">
              <div className="map-selected-header">
                <div>
                  <h2>{selectedLocation.name}</h2>

                  {/* Display the location description when available. */}
                  {selectedLocation.description && (
                    <p>{selectedLocation.description}</p>
                  )}

                  {/* Show the address for the selected map destination. */}
                  {selectedLocation.address && (
                    <p>
                      <strong>Address:</strong> {selectedLocation.address}
                    </p>
                  )}

                  {/* Format the location type for readability. */}
                  {selectedLocation.type && (
                    <p>
                      <strong>Type:</strong>{' '}
                      {selectedLocation.type
                        .replace(/[_-]/g, ' ')
                        .replace(/\b\w/g, (character: string) =>
                          character.toUpperCase(),
                        )}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  className="map-selected-close"
                  aria-label="Close"
                  onClick={() => setSelectedLocation(null)}
                >
                  <X size={18} aria-hidden="true" />
                </button>
              </div>
              <div className="map-selected-reward">
                <span>
                  {
                    COMPENSATION_LABELS[
                      selectedLocation.compensation as keyof typeof COMPENSATION_LABELS
                    ]
                  }
                </span>
                <p>{estimate}</p>
              </div>
              {session ? (
                !trip && (
                  <button
                    type="button"
                    className="map-location-button"
                    disabled={tripLoading || tripBusy || uploading}
                    onClick={() => void beginTrip(selectedLocation)}
                  >
                    {tripLoading
                      ? 'Loading trip…'
                      : tripBusy
                        ? 'Starting trip…'
                        : 'Start trip'}
                  </button>
                )
              ) : (
                <Link to="/login" className="map-location-button">
                  Log in to start trip
                </Link>
              )}
            </div>
          )}
        {!trip &&
          (routeInfo ? routeInfo.name !== target?.name : routeMessage) && (
            <div className="map-route" role="status">
              {routeInfo ? (
                <p>
                  {routeInfo.name !== selectedLocation?.name && (
                    <>
                      Walking to <strong>{routeInfo.name}</strong> ·{' '}
                    </>
                  )}
                  <span className="whitespace-nowrap">
                    {(routeInfo.meters / 1609.344).toFixed(1)} mi ·{' '}
                    {Math.max(1, Math.round(routeInfo.seconds / 60))} min
                  </span>
                </p>
              ) : (
                <p>{routeMessage}</p>
              )}
            </div>
          )}
        {target && (
          <div className="map-upload">
            {nearby.length > 1 ? (
              <label>
                You’re at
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
              <div className="map-selected-header">
                <h2>You’re at {target.name}</h2>
              </div>
            )}
            <div className="map-selected-reward">
              <span>{COMPENSATION_LABELS[target.compensation]}</span>
              {session && <p role="status">{rewardText}</p>}
            </div>
            {session ? (
              <>
                <button
                  type="button"
                  className="auth-button"
                  disabled={uploading || tripBusy}
                  onClick={() => {
                    photoLocation.current = target
                    photoInput.current?.click()
                  }}
                >
                  {uploadState === 'preparing'
                    ? 'Preparing photo…'
                    : uploadState === 'uploading'
                      ? 'Uploading photo…'
                      : 'Upload a photo'}
                </button>
                <p className="text-sm text-muted-foreground">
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
        {trip && (
          <div className="map-upload">
            {!target && tripDestination && (
              <>
                <div className="map-selected-header">
                  <h2>{tripDestination.name}</h2>
                </div>
                <div className="map-selected-reward">
                  <span>
                    {COMPENSATION_LABELS[tripDestination.compensation]}
                  </span>
                  <p role="status">{rewardText}</p>
                </div>
              </>
            )}
            <div className="map-route">
              <p role="status">
                {routeInfo
                  ? routeInfo.name !== target?.name &&
                    `${(routeInfo.meters / 1609.344).toFixed(1)} mi left`
                  : routeMessage}
              </p>
              <button
                type="button"
                disabled={tripBusy || uploading}
                onClick={() => void cancelTrip()}
              >
                {tripBusy ? 'Canceling trip…' : 'Cancel trip'}
              </button>
            </div>
          </div>
        )}
        {uploading && !target && <p role="status">Uploading your photo…</p>}
        {uploadError && (
          <p role="alert" className="auth-error">
            {uploadError}
          </p>
        )}
        {uploadMessage && <p role="status">{uploadMessage}</p>}
        {locationMessage && <p role="status">{locationMessage}</p>}
      </div>
      <dialog
        ref={infoDialog}
        className="info-dialog"
        aria-labelledby="info-dialog-title"
      >
        <div className="map-selected-header">
          <h2 id="info-dialog-title">How it works</h2>
          <button
            type="button"
            className="map-selected-close"
            aria-label="Close"
            onClick={() => infoDialog.current?.close()}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        <p>
          Pick a marker, start a trip, walk there, and upload a photo. Each
          marker shows what it rewards.
        </p>
        <dl>
          <dt>Points</dt>
          <dd>
            Points track your journey learning the area over time. You earn them
            once your photo is approved, and farther trips earn more.
          </dd>
          <dt>Trinkets</dt>
          <dd>
            Trinkets are collectibles, like keychains, that you get by visiting
            different locations. Show them off to your friends.
          </dd>
          <dt>Money</dt>
          <dd>
            Money is how we pay you for visiting special locations that are a
            high priority for us.
          </dd>
        </dl>
        {askLocation ? (
          <>
            <p>
              We use your location to route you to markers and confirm you’re
              there.
            </p>
            <button
              type="button"
              className="auth-button"
              onClick={() => {
                setAskLocation(false)
                infoDialog.current?.close()
                requestLocation.current?.()
              }}
            >
              Share my location
            </button>
          </>
        ) : (
          <button
            type="button"
            className="auth-button"
            onClick={() => infoDialog.current?.close()}
          >
            Got it
          </button>
        )}
      </dialog>
      {/* Outside the card: the card unmounts when GPS drops, which would
          discard a photo chosen while the picker is open. */}
      <input
        ref={photoInput}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        hidden
        onChange={(event) => {
          const photo = event.target.files?.[0]
          event.target.value = ''
          if (photo && photoLocation.current)
            void upload(photo, photoLocation.current)
        }}
      />
    </>
  )
}
