import { Link, createFileRoute } from '@tanstack/react-router'
import { getAcceptedImages } from '#/lib/gallery.functions'

export const Route = createFileRoute('/gallery')({
  validateSearch: (search: Record<string, unknown>) => {
    const page = Number(search.page ?? 1)
    return {
      page:
        Number.isSafeInteger(page) && page > 0 && page <= 1000000 ? page : 1,
    }
  },
  loaderDeps: ({ search }) => ({ page: search.page }),
  loader: ({ deps }) => getAcceptedImages({ data: deps.page }),
  head: () => ({ meta: [{ title: 'Accepted images | Capstone' }] }),
  pendingComponent: () => (
    <main className="gallery-page">
      <p role="status">Loading accepted images…</p>
    </main>
  ),
  errorComponent: () => (
    <main className="gallery-page">
      <h1 className="display-title">Unable to load images</h1>
      <p role="alert">Please try again in a moment.</p>
      <Link to="/gallery" search={{ page: 1 }} reloadDocument>
        Try again
      </Link>
    </main>
  ),
  component: Gallery,
})

function Gallery() {
  const { images, hasNextPage } = Route.useLoaderData()
  const { page } = Route.useSearch()
  return (
    <>
      <nav className="page-nav" aria-label="Page">
        <Link to="/">Back to the map</Link>
        <Link to="/notifications">Your submissions</Link>
      </nav>
      <main className="gallery-page">
        <header className="gallery-header">
          <h1 className="display-title">Accepted images</h1>
          <p>
            Explore contributions from the community, reviewed and accepted at
            locations around town. Open a photo to view it in full or share its
            link.
          </p>
        </header>
        {images.length === 0 ? (
          <section className="gallery-empty" aria-label="No images">
            <h2>
              {page === 1
                ? 'The collection starts here'
                : 'No more images on this page'}
            </h2>
            <p>
              {page === 1
                ? 'Accepted contributions will appear here. Visit a marker on the map to contribute a photo.'
                : 'Return to the previous page to keep exploring.'}
            </p>
            <Link to="/">Explore the map</Link>
          </section>
        ) : (
          <ul className="gallery-grid" aria-label="Accepted contributions">
            {images.map((image) => (
              <li key={image.id}>
                <a
                  href={`/api/gallery/${encodeURIComponent(image.id)}/photo`}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={`Open photo of ${image.locationName} (opens in a new tab)`}
                >
                  <img
                    src={`/api/gallery/${encodeURIComponent(image.id)}/photo`}
                    alt={`Accepted contribution at ${image.locationName}`}
                    loading="lazy"
                    width="640"
                    height="480"
                  />
                </a>
                <h2>{image.locationName}</h2>
                <p>
                  Submitted{' '}
                  <time dateTime={new Date(image.createdAt).toISOString()}>
                    {new Date(image.createdAt).toLocaleDateString('en-US', {
                      year: 'numeric',
                      month: 'short',
                      day: 'numeric',
                      timeZone: 'UTC',
                    })}
                  </time>
                </p>
              </li>
            ))}
          </ul>
        )}
        {(page > 1 || hasNextPage) && (
          <nav className="gallery-pagination" aria-label="Gallery pages">
            {page > 1 && (
              <Link to="/gallery" search={{ page: page - 1 }}>
                Previous page
              </Link>
            )}
            <span>Page {page}</span>
            {hasNextPage && (
              <Link to="/gallery" search={{ page: page + 1 }}>
                Next page
              </Link>
            )}
          </nav>
        )}
      </main>
    </>
  )
}
