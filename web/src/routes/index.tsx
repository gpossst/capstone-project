import { useEffect, useRef, useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import type { Map as LeafletMap } from 'leaflet'
import 'leaflet/dist/leaflet.css'
import markerIcon from 'leaflet/dist/images/marker-icon.png'
import markerIconRetina from 'leaflet/dist/images/marker-icon-2x.png'
import markerShadow from 'leaflet/dist/images/marker-shadow.png'
import BetterAuthHeader from '#/integrations/better-auth/header-user'
import { getLocations } from '#/lib/locations.functions'

const BLACKSBURG: [number, number] = [37.2296, -80.4139]

export const Route = createFileRoute('/')({
  loader: () => getLocations(),
  component: Home,
})

function Home() {
  const locations = Route.useLoaderData()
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
          ({ coords }) => {
            if (disposed) return
            setLocationMessage(null)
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
            const messages: Record<number, string> = {
              1: 'Location access is blocked by your browser or device. Enable location access in both settings, then try again.',
              2: 'Your device could not determine your location. Check that location services are enabled.',
              3: 'Finding your location took too long. Your device will keep trying.',
            }
            setLocationMessage(
              messages[err.code] ?? 'Your location is unavailable.',
            )
          },
          { enableHighAccuracy: false, maximumAge: 60_000, timeout: 15_000 },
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
