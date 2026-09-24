import { useEffect, useRef } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import type { Map as LeafletMap } from 'leaflet'
import 'leaflet/dist/leaflet.css'

const BLACKSBURG: [number, number] = [37.2296, -80.4139]

export const Route = createFileRoute('/')({ component: Home })

function Home() {
  const container = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = container.current
    if (!el) return
    let map: LeafletMap | undefined

    import('leaflet').then((L) => {
      map = L.map(el).setView(BLACKSBURG, 13)
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap contributors',
        maxZoom: 19,
      }).addTo(map)
      L.marker(BLACKSBURG).addTo(map).bindPopup('Blacksburg, VA')
    })

    return () => {
      map?.remove()
    }
  }, [])

  return <div ref={container} className="h-dvh w-full" />
}
