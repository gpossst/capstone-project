import { useEffect, useRef } from 'react'
import type { Map as LeafletMap, CircleMarker } from 'leaflet'
import 'leaflet/dist/leaflet.css'

/**
 * Admin Location Map Picker
 *
 * Displays an interactive map centered on Virginia Tech.
 *
 * Administrators can click anywhere on the map to select
 * a location. The selected latitude and longitude are sent
 * back to the parent form through the onSelect callback.
 *
 * Leaflet is imported dynamically because it requires browser
 * APIs and this application uses server-side rendering.
 */

type AdminLocationMapProps = {
  latitude: number | null
  longitude: number | null
  onSelect: (latitude: number, longitude: number) => void
}

// Default map location: Virginia Tech / Blacksburg.
const DEFAULT_LATITUDE = 37.2296
const DEFAULT_LONGITUDE = -80.4139

export function AdminLocationMap({
  latitude,
  longitude,
  onSelect,
}: AdminLocationMapProps) {
  // Reference to the HTML element containing the map.
  const containerRef = useRef<HTMLDivElement>(null)

  // References to the Leaflet map and selection marker.
  const mapRef = useRef<LeafletMap | null>(null)
  const markerRef = useRef<CircleMarker | null>(null)

  // Keep the latest selection callback available to Leaflet.
  const onSelectRef = useRef(onSelect)

  useEffect(() => {
    onSelectRef.current = onSelect
  }, [onSelect])

  /**
   * Initialize the Leaflet map in the browser.
   *
   * Adds OpenStreetMap tiles, displays an existing selected
   * point, and registers a click handler for selecting
   * new coordinates.
   */
  useEffect(() => {
    let disposed = false
    let map: LeafletMap | null = null

    async function initializeMap() {
      const L = await import('leaflet')

      // Avoid initializing after the component has unmounted.
      if (disposed || !containerRef.current) return

      const hasValidCoordinates =
        latitude !== null &&
        longitude !== null &&
        Number.isFinite(latitude) &&
        Number.isFinite(longitude) &&
        Math.abs(latitude) <= 90 &&
        Math.abs(longitude) <= 180

      const center: [number, number] = hasValidCoordinates
        ? [latitude, longitude]
        : [DEFAULT_LATITUDE, DEFAULT_LONGITUDE]

      // Create the Leaflet map.
      map = L.map(containerRef.current).setView(
        center,
        hasValidCoordinates ? 16 : 14,
      )

      mapRef.current = map

      // Add the OpenStreetMap tile layer.
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap contributors',
        maxZoom: 19,
      }).addTo(map)

      // Create a circular selection marker.
      const marker = L.circleMarker(center, {
        radius: 9,
        color: '#173f44',
        fillColor: '#4a9a9f',
        fillOpacity: 0.9,
        weight: 3,
      })

      markerRef.current = marker

      if (hasValidCoordinates) {
        marker.addTo(map)
      }

      /**
       * When the administrator clicks the map:
       * 1. Read the selected coordinates.
       * 2. Move the selection marker.
       * 3. Notify the parent form.
       */
      map.on('click', (event: L.LeafletMouseEvent) => {
        const selectedLatitude = Number(event.latlng.lat.toFixed(6))

        const selectedLongitude = Number(event.latlng.lng.toFixed(6))

        marker.setLatLng([selectedLatitude, selectedLongitude])

        if (map && !map.hasLayer(marker)) {
          marker.addTo(map)
        }

        onSelectRef.current(selectedLatitude, selectedLongitude)
      })

      // Ensure Leaflet calculates the map size correctly.
      requestAnimationFrame(() => {
        if (!disposed) {
          map?.invalidateSize()
        }
      })
    }

    void initializeMap()

    // Clean up Leaflet resources on component unmount.
    return () => {
      disposed = true
      map?.remove()
      mapRef.current = null
      markerRef.current = null
    }

    // Initialize only once. Coordinate updates are handled below.
  }, [])

  /**
   * Keep the map marker synchronized when latitude and
   * longitude are edited manually in the parent form.
   */
  useEffect(() => {
    if (
      latitude === null ||
      longitude === null ||
      !Number.isFinite(latitude) ||
      !Number.isFinite(longitude) ||
      Math.abs(latitude) > 90 ||
      Math.abs(longitude) > 180
    ) {
      return
    }

    const map = mapRef.current
    const marker = markerRef.current

    if (!map || !marker) return

    const coordinates: [number, number] = [latitude, longitude]

    marker.setLatLng(coordinates)

    if (!map.hasLayer(marker)) {
      marker.addTo(map)
    }

    map.panTo(coordinates)
  }, [latitude, longitude])

  return (
    <div className="admin-location-map-section">
      <p className="admin-location-map-instructions">
        Click the map to select a bounty location, or enter its coordinates
        manually.
      </p>

      <div
        ref={containerRef}
        className="admin-location-map"
        role="group"
        aria-label="Interactive bounty location picker"
      />
    </div>
  )
}
