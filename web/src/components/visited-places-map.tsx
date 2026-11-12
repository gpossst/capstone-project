import { useEffect, useRef, useState } from 'react'
import type { Map as LeafletMap } from 'leaflet'
import 'leaflet/dist/leaflet.css'

export type VisitedPlace = {
  id: number
  name: string
  latitude: number
  longitude: number
  photoId: string | null
  label: string
}

export const PIN_SVG =
  '<svg width="28" height="40" viewBox="0 0 28 40" aria-hidden="true"><path fill="#861f41" stroke="#fff" stroke-width="2" d="M14 1C6.8 1 1 6.8 1 14c0 9.8 13 25 13 25s13-15.2 13-25C27 6.8 21.2 1 14 1Z"/><circle cx="14" cy="14" r="5" fill="#e5751f"/></svg>'

// Same pin with colors swapped, for locations released in the last 24 hours.
export const NEW_PIN_SVG =
  '<svg width="28" height="40" viewBox="0 0 28 40" aria-hidden="true"><path fill="#e5751f" stroke="#fff" stroke-width="2" d="M14 1C6.8 1 1 6.8 1 14c0 9.8 13 25 13 25s13-15.2 13-25C27 6.8 21.2 1 14 1Z"/><circle cx="14" cy="14" r="5" fill="#861f41"/></svg>'

const photoUrl = (id: string) => `/api/gallery/${encodeURIComponent(id)}/photo`

// Leaflet needs the browser, so it loads after mount (the app is SSR'd).
export function VisitedPlacesMap({ places }: { places: VisitedPlace[] }) {
  const containerRef = useRef<HTMLDivElement>(null)
  const dialogRef = useRef<HTMLDialogElement>(null)
  const [viewing, setViewing] = useState<VisitedPlace | null>(null)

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
      const pin = L.divIcon({
        className: 'map-pin',
        html: PIN_SVG,
        iconSize: [28, 40],
        iconAnchor: [14, 40],
        tooltipAnchor: [14, -20],
      })
      for (const place of places) {
        let icon = pin
        if (place.photoId) {
          const img = document.createElement('img')
          img.src = photoUrl(place.photoId)
          img.alt = place.label
          img.decoding = 'async'
          icon = L.divIcon({
            className: 'photo-pin',
            html: img,
            iconSize: [56, 56],
            tooltipAnchor: [28, 0],
          })
        }
        const marker = L.marker([place.latitude, place.longitude], {
          icon,
          riseOnHover: true,
        }).addTo(map)
        const open = () => {
          setViewing(place)
          dialogRef.current?.showModal()
        }
        // Markers are focusable; Enter opens the photo like a click.
        if (place.photoId)
          marker.on('click', open).on('keypress', (event) => {
            if (event.originalEvent.key === 'Enter') open()
          })
        marker.bindTooltip(() => {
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
    <>
      <div
        ref={containerRef}
        className="visited-map"
        role="region"
        aria-label="Map of visited places"
      />
      <dialog
        ref={dialogRef}
        className="photo-dialog"
        aria-label={viewing ? `Photo of ${viewing.name}` : 'Photo'}
        // Tap anywhere to dismiss; Esc closes it natively.
        onClick={() => dialogRef.current?.close()}
        onClose={() => setViewing(null)}
      >
        {viewing?.photoId && (
          <>
            <img src={photoUrl(viewing.photoId)} alt={viewing.label} />
            <button type="button" className="photo-dialog-close" autoFocus>
              Close
            </button>
          </>
        )}
      </dialog>
    </>
  )
}
