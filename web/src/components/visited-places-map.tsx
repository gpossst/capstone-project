import { useEffect, useRef } from 'react'
import type { Map as LeafletMap } from 'leaflet'
import 'leaflet/dist/leaflet.css'

export type VisitedPlace = {
  id: number
  name: string
  latitude: number
  longitude: number
  photoId: string
  label: string
}

// Leaflet needs the browser, so it loads after mount (the app is SSR'd).
export function VisitedPlacesMap({ places }: { places: VisitedPlace[] }) {
  const containerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let disposed = false
    let map: LeafletMap | undefined
    void import('leaflet').then((L) => {
      if (disposed || !containerRef.current) return
      map = L.map(containerRef.current)
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap contributors',
        maxZoom: 19,
      }).addTo(map)
      for (const place of places) {
        const img = document.createElement('img')
        img.src = `/api/gallery/${encodeURIComponent(place.photoId)}/photo`
        img.alt = place.label
        img.decoding = 'async'
        const icon = L.divIcon({
          className: 'photo-pin',
          html: img,
          iconSize: [56, 56],
          tooltipAnchor: [28, 0],
        })
        L.marker([place.latitude, place.longitude], { icon, riseOnHover: true })
          .addTo(map)
          .bindTooltip(() => {
            const label = document.createElement('span')
            label.textContent = place.label
            return label
          })
      }
      map.fitBounds(
        L.latLngBounds(places.map((p) => [p.latitude, p.longitude])),
        { padding: [48, 48], maxZoom: 16 },
      )
    })
    return () => {
      disposed = true
      map?.remove()
    }
  }, [places])

  return (
    <div
      ref={containerRef}
      className="visited-map"
      role="region"
      aria-label="Map of visited places"
    />
  )
}
