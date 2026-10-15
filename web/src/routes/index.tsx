import { useEffect, useRef, useState } from 'react'
import { Link, createFileRoute, useRouter } from '@tanstack/react-router'
import type { Map as LeafletMap } from 'leaflet'
import 'leaflet/dist/leaflet.css'
import markerIcon from 'leaflet/dist/images/marker-icon.png'
import markerIconRetina from 'leaflet/dist/images/marker-icon-2x.png'
import markerShadow from 'leaflet/dist/images/marker-shadow.png'
import BetterAuthHeader from '#/integrations/better-auth/header-user'
import { getLocations } from '#/lib/locations.functions'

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
  const requestLocation = useRef<(() => void) | null>(null)
  const [mapReady, setMapReady] = useState(false)
  const [locationMessage, setLocationMessage] = useState<string | null>(null)

  useEffect(() => {
    const el = container.current
    if (!el) return
    let map: LeafletMap | undefined
    let watch: number | undefined
    let disposed = false

    import('leaflet').then((L) => {
      if (disposed) return
      map = L.map(el).setView(BLACKSBURG, 13)
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap contributors',
        maxZoom: 19,
      }).addTo(map)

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
            const here: [number, number] = [coords.latitude, coords.longitude]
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
                  disabled={uploading}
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
