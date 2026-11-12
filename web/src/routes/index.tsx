import { useEffect, useRef, useState } from 'react'
import { Link, createFileRoute, useRouter } from '@tanstack/react-router'
import type * as Leaflet from 'leaflet'
import {
  Banknote,
  Bell,
  CalendarDays,
  Camera,
  ChevronRight,
  CircleUser,
  Compass,
  Footprints,
  Gift,
  Info,
  LayoutGrid,
  LocateFixed,
  MapPin,
  Navigation,
  Trophy,
  Users,
  X,
} from 'lucide-react'
import 'leaflet/dist/leaflet.css'
import { PIN_SVG } from '#/components/visited-places-map'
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
import {
  distanceMeters,
  MAX_PHOTOS,
  SUBMISSION_RADIUS_METERS,
} from '#/lib/submissions'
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
  const { data: session, isPending: sessionPending } = authClient.useSession()
  const photoInput = useRef<HTMLInputElement>(null)
  // The marker the open file picker is for. GPS can drop while it's open.
  const photoLocation = useRef<Location | null>(null)
  const [position, setPosition] = useState<GeolocationPosition | null>(null)
  const [uploadState, setUploadState] = useState<
    'preparing' | 'uploading' | null
  >(null)
  const uploading = uploadState !== null
  // Chosen photos wait here for the user to confirm or swap them.
  const [pendingPhoto, setPendingPhoto] = useState<{
    files: File[]
    urls: string[]
    location: Location
  } | null>(null)
  useEffect(() => {
    if (!pendingPhoto) return
    return () => pendingPhoto.urls.forEach((url) => URL.revokeObjectURL(url))
  }, [pendingPhoto])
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

  async function upload(photos: File[], location: Location) {
    setUploadError('')
    setUploadMessage('')
    setUploadState('preparing')
    try {
      // One at a time: decoding several full-size photos at once can exhaust
      // memory on phones.
      const optimized: File[] = []
      for (const photo of photos) optimized.push(await optimizePhoto(photo))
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
      for (const photo of optimized) data.append('photo', photo)
      await trackingQueue.current
      if (tripRef.current) data.set('tripId', tripRef.current.id)
      setUploadState('uploading')
      const submitted = await submitPhoto({ data })
      setPendingPhoto(null)
      tripRef.current = null
      setTrip(null)
      setSelectedLocation((selected: Location | null) =>
        selected?.id === location.id ? null : selected,
      )
      clearRoute.current?.()
      await router.invalidate()
      const submittedLabel =
        photos.length > 1
          ? `${photos.length} photos submitted.`
          : 'Photo submitted.'
      setUploadMessage(
        submitted.tooFast
          ? `${submittedLabel} No points: you arrived faster than walking or biking pace.`
          : submitted.alreadyEarned
            ? `${submittedLabel} No new points.`
            : `${submittedLabel} ${formatPoints(submitted.points)} pending approval.`,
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
  const photoGuide = useRef<HTMLDialogElement>(null)
  // True until the user asks to share location from the intro.
  const [askLocation, setAskLocation] = useState(false)
  // Signed-out visitors and brand-new accounts get the extended intro.
  const [welcome, setWelcome] = useState(false)
  useEffect(() => {
    if (sessionPending) return
    const justSignedUp = window.location.hash === '#welcome'
    if (session && !justSignedUp) return
    if (justSignedUp)
      history.replaceState(history.state, '', window.location.pathname)
    setWelcome(true)
    if (!infoDialog.current?.open) infoDialog.current?.showModal()
  }, [sessionPending])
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
        html: PIN_SVG,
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
          if (!infoDialog.current?.open) infoDialog.current?.showModal()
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

  const photoGuideButton = (
    <button
      type="button"
      className="photo-guide-button"
      onClick={() => photoGuide.current?.showModal()}
    >
      <Camera size={16} aria-hidden="true" />
      What makes a good photo?
    </button>
  )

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
          aria-label="Info"
          title="Info"
          onClick={() => infoDialog.current?.showModal()}
        >
          <Info size={20} aria-hidden="true" />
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
              {photoGuideButton}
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
        {pendingPhoto && (
          <div className="map-upload">
            <div className="map-selected-header">
              <div>
                <h2>
                  {pendingPhoto.files.length > 1
                    ? `Submit these ${pendingPhoto.files.length} photos?`
                    : 'Submit this photo?'}
                </h2>
                <p>{pendingPhoto.location.name}</p>
              </div>
              <button
                type="button"
                className="map-selected-close"
                aria-label="Discard photos"
                disabled={uploading}
                onClick={() => setPendingPhoto(null)}
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>
            <div className="photo-confirm-previews">
              {pendingPhoto.urls.map((url, n) => (
                <img
                  key={url}
                  className="photo-confirm-preview"
                  src={url}
                  alt={`Your selected photo ${n + 1} of ${pendingPhoto.urls.length}`}
                />
              ))}
            </div>
            {trip && <p>Submitting ends your trip.</p>}
            <button
              type="button"
              className="auth-button"
              disabled={uploading || tripBusy}
              onClick={() =>
                void upload(pendingPhoto.files, pendingPhoto.location)
              }
            >
              {uploadState === 'preparing'
                ? 'Preparing photo…'
                : uploadState === 'uploading'
                  ? 'Uploading…'
                  : pendingPhoto.files.length > 1
                    ? 'Submit photos'
                    : 'Submit photo'}
            </button>
            <button
              type="button"
              className="photo-confirm-swap"
              disabled={uploading}
              onClick={() => {
                photoLocation.current = pendingPhoto.location
                photoInput.current?.click()
              }}
            >
              Choose different photos
            </button>
          </div>
        )}
        {target && !pendingPhoto && (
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
                  Upload a photo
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
            {photoGuideButton}
          </div>
        )}
        {trip && !pendingPhoto && (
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
            {!target && photoGuideButton}
          </div>
        )}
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
        onClose={() => setWelcome(false)}
      >
        <div className="map-selected-header">
          <h2 id="info-dialog-title">{welcome ? 'Welcome!' : 'Info'}</h2>
          <button
            type="button"
            className="map-selected-close"
            aria-label="Close"
            onClick={() => infoDialog.current?.close()}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        <p className="info-dates">
          <CalendarDays size={20} aria-hidden="true" />
          Thu, Nov 12 – Wed, Nov 18
        </p>
        <p>
          Thanks for playing! This is our capstone project, and we’re studying
          how different rewards get people out exploring.
        </p>
        <ol className="info-steps" aria-label="How it works">
          {(
            [
              [MapPin, 'Pick a marker'],
              [Navigation, 'Start a trip'],
              [Footprints, 'Walk there'],
              [Camera, 'Snap a photo'],
            ] as const
          ).map(([Icon, label]) => (
            <li key={label}>
              <span className="info-icon">
                <Icon size={18} aria-hidden="true" />
              </span>
              {label}
            </li>
          ))}
        </ol>
        <h3 className="info-heading">Rewards</h3>
        <ul className="info-rows">
          <li>
            <span className="info-icon">
              <Compass size={18} aria-hidden="true" />
            </span>
            <div>
              <strong>Points</strong>
              <p>Every marker. Farther trips earn more.</p>
            </div>
          </li>
          <li>
            <span className="info-icon">
              <Banknote size={18} aria-hidden="true" />
            </span>
            <div>
              <strong>Money</strong>
              <p>
                First photo at a money marker wins $10. The top three on the
                leaderboard win $30, $20, and $10 when the competition ends.
              </p>
            </div>
          </li>
          <li>
            <span className="info-icon">
              <Gift size={18} aria-hidden="true" />
            </span>
            <div>
              <strong>Trinkets</strong>
              <p>
                Finish a trinket marker and we’ll tell you where to pick up a
                3D-printed Hokie Bird.
              </p>
            </div>
          </li>
        </ul>
        {welcome && (
          <>
            <h3 className="info-heading">Make the most of it</h3>
            <ul className="info-links">
              <li>
                <Link to="/friends" search={{ q: '' }}>
                  <Users size={18} aria-hidden="true" />
                  <span>Add friends to compete with</span>
                  <ChevronRight size={16} aria-hidden="true" />
                </Link>
              </li>
              <li>
                <Link to="/leaderboard">
                  <Trophy size={18} aria-hidden="true" />
                  <span>Climb the leaderboard</span>
                  <ChevronRight size={16} aria-hidden="true" />
                </Link>
              </li>
              <li>
                <Link to="/account">
                  <CircleUser size={18} aria-hidden="true" />
                  <span>Add your Venmo for cash rewards</span>
                  <ChevronRight size={16} aria-hidden="true" />
                </Link>
              </li>
              <li>
                <Link to="/notifications">
                  <Bell size={18} aria-hidden="true" />
                  <span>Track your submissions</span>
                  <ChevronRight size={16} aria-hidden="true" />
                </Link>
              </li>
              <li>
                <Link to="/gallery" search={{ page: 1 }}>
                  <LayoutGrid size={18} aria-hidden="true" />
                  <span>Browse the gallery</span>
                  <ChevronRight size={16} aria-hidden="true" />
                </Link>
              </li>
            </ul>
          </>
        )}
        <p className="info-note" role="note">
          <Info size={16} aria-hidden="true" />
          All rewards require approval. We review every submission, so rewards
          aren’t instant, and only clear, good-quality photos of the location
          are approved.
        </p>
        <p className="info-contact">
          Found a bug or need help? Email Garrett Post at{' '}
          <a href="mailto:gpost@vt.edu">gpost@vt.edu</a>.
        </p>
        {askLocation ? (
          <>
            <p>
              We use your location to route you to markers and confirm you’ve
              arrived.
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
        ) : welcome && !session ? (
          <Link to="/signup" className="auth-button">
            Create an account
          </Link>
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
      <dialog
        ref={photoGuide}
        className="info-dialog"
        aria-labelledby="photo-guide-title"
      >
        <div className="map-selected-header">
          <h2 id="photo-guide-title">What makes a good photo</h2>
          <button
            type="button"
            className="map-selected-close"
            aria-label="Close"
            onClick={() => photoGuide.current?.close()}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        <p>
          This project is also an investigation into open-source intelligence
          (OSINT): building a useful picture of places from publicly available
          information. Photos like yours can give emergency responders context
          about an area before they arrive, and they improve the information
          anyone can look up.
        </p>
        <h3 className="info-heading">The best submissions</h3>
        <ul className="info-list">
          <li>
            <strong>Are panoramas.</strong> Most phone cameras have a Pano mode.
            If yours doesn’t, frame as wide as you can (try the 0.5× lens).
          </li>
          <li>
            <strong>Show the full area,</strong> not just one detail or a
            close-up.
          </li>
          <li>
            <strong>Include landmarks</strong> like buildings, towers, signs, or
            mountains that help pin down where you were standing.
          </li>
        </ul>
        <h3 className="info-heading">Examples</h3>
        <figure className="photo-guide-example">
          <div>
            <img
              src="/examples/drillfield-panorama.jpg"
              alt="A 360-degree panorama of the Drillfield, with Burruss Hall and the surrounding campus buildings along the horizon"
              loading="lazy"
            />
          </div>
          <figcaption>
            A full 360° panorama of the Drillfield. Burruss Hall and the ring of
            buildings make the spot easy to place. Scroll to see it all.
            <span>Photo: Tae Yoon Park, public domain.</span>
          </figcaption>
        </figure>
        <figure className="photo-guide-example">
          <div>
            <img
              src="/examples/lane-stadium-panorama.jpg"
              alt="A phone panorama of Lane Stadium from the upper stands, showing the whole field, the scoreboard, Cassell Coliseum, and the mountains beyond"
              loading="lazy"
            />
          </div>
          <figcaption>
            A phone panorama of Lane Stadium. It takes in the whole bowl plus
            Cassell Coliseum and the mountains behind it.
            <span>
              Photo: CBGator87,{' '}
              <a
                href="https://creativecommons.org/licenses/by-sa/3.0/"
                target="_blank"
                rel="noreferrer"
              >
                CC BY-SA 3.0
              </a>
              .
            </span>
          </figcaption>
        </figure>
        <button
          type="button"
          className="auth-button"
          onClick={() => photoGuide.current?.close()}
        >
          Got it
        </button>
      </dialog>
      {/* Outside the card: the card unmounts when GPS drops, which would
          discard a photo chosen while the picker is open. */}
      <input
        ref={photoInput}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        multiple
        hidden
        onChange={(event) => {
          const files = Array.from(event.target.files ?? [])
          event.target.value = ''
          const location = photoLocation.current
          if (files.length > MAX_PHOTOS) {
            setUploadError(`Choose up to ${MAX_PHOTOS} photos.`)
          } else if (files.length && location) {
            setUploadError('')
            setPendingPhoto({
              files,
              urls: files.map((file) => URL.createObjectURL(file)),
              location,
            })
          }
        }}
      />
    </>
  )
}
