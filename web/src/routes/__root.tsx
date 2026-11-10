import { useEffect, useState } from 'react'
import { HeadContent, Scripts, createRootRoute } from '@tanstack/react-router'
import { TanStackRouterDevtoolsPanel } from '@tanstack/react-router-devtools'
import { TanStackDevtools } from '@tanstack/react-devtools'

import appCss from '../styles.css?url'

export const Route = createRootRoute({
  head: () => ({
    meta: [
      {
        charSet: 'utf-8',
      },
      {
        name: 'viewport',
        content: 'width=device-width, initial-scale=1',
      },
      {
        name: 'theme-color',
        content: '#861f41',
      },
      {
        title: 'Capstone',
      },
    ],
    links: [
      {
        rel: 'stylesheet',
        href: appCss,
      },
    ],
  }),
  shellComponent: RootDocument,
})

function RootDocument({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body>
        <LocationGate>{children}</LocationGate>

        {/* Only display debugging tools during local development. */}
        {import.meta.env.DEV && (
          <TanStackDevtools
            config={{
              // Bottom-right covered the map sheet's Cancel trip button on phones.
              position: 'middle-right',
            }}
            plugins={[
              {
                name: 'Tanstack Router',
                render: <TanStackRouterDevtoolsPanel />,
              },
            ]}
          />
        )}

        <Scripts />
      </body>
    </html>
  )
}

function LocationGate({ children }: { children: React.ReactNode }) {
  const [allowed, setAllowed] = useState(false)
  const [message, setMessage] = useState('Enable location to use the app.')
  const requestLocation = () => {
    if (!window.isSecureContext || !('geolocation' in navigator)) {
      setMessage(
        'Location requires a supported browser and HTTPS or localhost.',
      )
      return
    }
    setMessage('Finding your location…')
    navigator.geolocation.getCurrentPosition(
      () => setAllowed(true),
      (error) => {
        setAllowed(false)
        setMessage(
          error.code === 1
            ? 'Location access is blocked. Enable it in your browser and device settings, then try again.'
            : 'Your location is unavailable. Check your device settings and try again.',
        )
      },
      { timeout: 15000 },
    )
  }
  useEffect(() => {
    let disposed = false
    let permission: PermissionStatus | undefined
    if (window.isSecureContext && 'permissions' in navigator) {
      void navigator.permissions
        .query({ name: 'geolocation' })
        .then((result) => {
          if (disposed) return
          permission = result
          const update = () => {
            if (result.state === 'granted') requestLocation()
            else setAllowed(false)
          }
          result.onchange = update
          update()
        })
        .catch(() => {})
    }
    return () => {
      disposed = true
      if (permission) permission.onchange = null
    }
  }, [])
  if (allowed) return children
  return (
    <main className="location-gate">
      <h1>Location is required</h1>
      <p role="status">{message}</p>
      <button
        type="button"
        className="map-location-button"
        onClick={requestLocation}
      >
        Enable location
      </button>
    </main>
  )
}
