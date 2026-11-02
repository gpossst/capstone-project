import { useState } from 'react'
import type { FormEvent } from 'react'
import {
  Link,
  createFileRoute,
  redirect,
  useRouter,
} from '@tanstack/react-router'
import { getSession } from '#/lib/auth.functions'
import { COMPENSATION_LABELS } from '#/lib/compensation'
import type { Compensation } from '#/lib/compensation'
import {
  createAdminLocation,
  getAdminLocations,
  updateAdminLocation,
  deleteAdminLocation,
} from '#/lib/admin.locations.functions'

import { AdminLocationMap } from '#/components/admin-location-map'

/**
 * Admin Location Management Page
 *
 * Displays all bounty locations and provides forms
 * for creating and updating location information.
 */

export const Route = createFileRoute('/admin/locations')({
  beforeLoad: async () => {
    const session = await getSession()

    if (!session) {
      throw redirect({ to: '/login' })
    }
  },

  // This server function independently verifies admin access.
  loader: () => getAdminLocations(),

  head: () => ({
    meta: [{ title: 'Manage Locations | VT Bounty' }],
  }),

  errorComponent: () => (
    <main className="auth-page">
      <section className="auth-panel">
        <h1 className="display-title">Locations unavailable</h1>
        <p>
          You may not have administrator access, or the locations could not be
          loaded.
        </p>
        <Link to="/">Return to the map</Link>
      </section>
    </main>
  ),

  component: AdminLocationsPage,
})

type LocationRecord = Awaited<ReturnType<typeof getAdminLocations>>[number]

type LocationForm = {
  name: string
  description: string
  address: string
  type: string
  compensation: Compensation
  latitude: string
  longitude: string
  releaseDate: string
}

/** Default values when creating a new location. */
function emptyForm(): LocationForm {
  return {
    name: '',
    description: '',
    address: '',
    type: 'location',
    compensation: 'points',
    latitude: '',
    longitude: '',
    releaseDate: '',
  }
}

/**
 * Convert an existing location to editable form fields.
 * datetime-local displays the date in the browser's timezone.
 */
function formFromLocation(location: LocationRecord): LocationForm {
  const date = new Date(location.releaseDate)
  const localDate = new Date(date.getTime() - date.getTimezoneOffset() * 60000)

  return {
    name: location.name,
    description: location.description ?? '',
    address: location.address ?? '',
    type: location.type,
    compensation: location.compensation,
    latitude: String(location.latitude),
    longitude: String(location.longitude),
    releaseDate: localDate.toISOString().slice(0, 16),
  }
}

/**
 * Build the administrator interface.
 *
 * Location records are loaded by the router and refreshed
 * after successful create/update operations.
 */
function AdminLocationsPage() {
  const locations = Route.useLoaderData()
  const router = useRouter()

  const [editingId, setEditingId] = useState<number | null>(null)
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState<LocationForm>(emptyForm)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  function updateField(
    field: Exclude<keyof LocationForm, 'compensation'>,
    value: string,
  ) {
    setForm((previous) => ({
      ...previous,
      [field]: value,
    }))
  }

  /** Begin creating a location. */
  function startCreate() {
    setEditingId(null)
    setForm(emptyForm())
    setError('')
    setMessage('')
    setShowForm(true)
  }

  /** Populate the form with an existing location. */
  function startEdit(location: LocationRecord) {
    setEditingId(location.id)
    setForm(formFromLocation(location))
    setError('')
    setMessage('')
    setShowForm(true)
  }

  /**
   * Save the form through a protected server function.
   * Converts local release times to UTC before submission.
   */
  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()

    // Prevent duplicate form submissions while saving.
    if (saving) return

    // Make sure both coordinates have been provided.
    // Without this check, Number('') would incorrectly become 0.
    if (form.latitude.trim() === '' || form.longitude.trim() === '') {
      setError('Select a location on the map or enter both coordinates.')
      return
    }

    // Ensure the release date contains a valid date and time.
    if (
      form.releaseDate.trim() === '' ||
      !Number.isFinite(new Date(form.releaseDate).getTime())
    ) {
      setError('Enter a valid release date and time.')
      return
    }

    // All initial validation passed. Begin saving.
    setSaving(true)
    setError('')
    setMessage('')

    try {
      const payload = {
        name: form.name,
        description: form.description,
        address: form.address,
        type: form.type,
        compensation: form.compensation,
        latitude: Number(form.latitude),
        longitude: Number(form.longitude),
        releaseDate: new Date(form.releaseDate).toISOString(),
      }

      if (editingId === null) {
        await createAdminLocation({ data: payload })
        setMessage('Location created successfully.')
      } else {
        await updateAdminLocation({
          data: { ...payload, id: editingId },
        })
        setMessage('Location updated successfully.')
      }

      await router.invalidate({ sync: true })
      setShowForm(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save location.')
    } finally {
      setSaving(false)
    }
  }

  const now = Date.now()

  /**
   * Delete a location after explicit administrator confirmation.
   *
   * The server function checks administrator permissions
   * and prevents deletion when associated records exist.
   */
  async function handleDelete(location: LocationRecord) {
    const confirmed = window.confirm(
      `Are you sure you want to delete "${location.name}"?\n\n` +
        'This action cannot be undone.',
    )

    // Cancel without changing the database.
    if (!confirmed) return

    setError('')
    setMessage('')

    try {
      // Request deletion through the protected server function.
      await deleteAdminLocation({
        data: { id: location.id },
      })

      // Close the form if it was open.
      setShowForm(false)

      // Display confirmation to the administrator.
      setMessage(`Deleted "${location.name}".`)

      // Refresh the location table.
      await router.invalidate({ sync: true })
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to delete location.',
      )
    }
  }

  return (
    <>
      <nav className="page-nav" aria-label="Page">
        <Link to="/admin">Back to Admin Dashboard</Link>
      </nav>
      <main className="auth-page admin-page admin-locations-page">
        <section className="auth-panel">
          <h1 className="display-title">Location Management</h1>

          <p>
            Create and manage VT Bounty locations, including scheduled and
            released challenges.
          </p>

          <button type="button" onClick={startCreate}>
            + Create Location
          </button>
        </section>

        {message && (
          <p className="admin-location-message" role="status">
            {message}
          </p>
        )}

        {!showForm && error && (
          <p className="admin-location-error" role="alert">
            {error}
          </p>
        )}

        {/* Location list */}
        <section
          className="account-submissions admin-location-list"
          aria-labelledby="locations-title"
        >
          <h2 id="locations-title" className="display-title">
            All Locations ({locations.length})
          </h2>

          {locations.length === 0 ? (
            <p>No locations have been created yet.</p>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table>
                <thead>
                  <tr>
                    <th scope="col">Name</th>
                    <th scope="col">Type</th>
                    <th scope="col">Release Date</th>
                    <th scope="col">Status</th>
                    <th scope="col">Actions</th>
                  </tr>
                </thead>

                <tbody>
                  {locations.map((location) => {
                    const released =
                      new Date(location.releaseDate).getTime() <= now

                    return (
                      <tr key={location.id}>
                        <td>{location.name}</td>
                        <td>{location.type}</td>
                        <td>
                          {new Date(location.releaseDate).toLocaleString()}
                        </td>
                        <td>{released ? 'Released' : 'Scheduled'}</td>

                        <td>
                          <div className="admin-location-actions">
                            <button
                              type="button"
                              onClick={() => startEdit(location)}
                            >
                              Edit
                            </button>

                            <button
                              type="button"
                              className="admin-location-delete"
                              onClick={() => void handleDelete(location)}
                            >
                              Delete
                            </button>
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Location create/edit form */}
        {showForm && (
          <section className="auth-panel admin-location-form-panel">
            {' '}
            <h2 className="display-title">
              {editingId === null ? 'Create Location' : 'Edit Location'}
            </h2>
            <form onSubmit={handleSubmit}>
              <div>
                <label htmlFor="location-name">Name</label>
                <input
                  id="location-name"
                  required
                  maxLength={150}
                  value={form.name}
                  onChange={(e) => updateField('name', e.target.value)}
                />
              </div>

              <div>
                <label htmlFor="location-description">Description</label>
                <textarea
                  id="location-description"
                  maxLength={2000}
                  value={form.description}
                  onChange={(e) => updateField('description', e.target.value)}
                />
              </div>

              <div>
                <label htmlFor="location-address">Address</label>
                <input
                  id="location-address"
                  maxLength={500}
                  value={form.address}
                  onChange={(e) => updateField('address', e.target.value)}
                />
              </div>

              <div>
                <label htmlFor="location-type">Type</label>
                <input
                  id="location-type"
                  required
                  maxLength={100}
                  value={form.type}
                  onChange={(e) => updateField('type', e.target.value)}
                />
              </div>

              <div>
                <label htmlFor="location-compensation">Compensation</label>
                <select
                  id="location-compensation"
                  value={form.compensation}
                  onChange={(e) =>
                    setForm((previous) => ({
                      ...previous,
                      compensation: e.target.value as Compensation,
                    }))
                  }
                >
                  {Object.entries(COMPENSATION_LABELS).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>

              {/* Interactive map coordinate picker */}
              <AdminLocationMap
                key={editingId ?? 'new'}
                latitude={
                  form.latitude.trim() === '' ? null : Number(form.latitude)
                }
                longitude={
                  form.longitude.trim() === '' ? null : Number(form.longitude)
                }
                onSelect={(latitude, longitude) => {
                  setForm((previous) => ({
                    ...previous,
                    latitude: String(latitude),
                    longitude: String(longitude),
                  }))
                }}
              />

              <div>
                <label htmlFor="location-latitude">Latitude</label>
                <input
                  id="location-latitude"
                  type="number"
                  required
                  step="any"
                  min={-90}
                  max={90}
                  value={form.latitude}
                  onChange={(e) => updateField('latitude', e.target.value)}
                />
              </div>

              <div>
                <label htmlFor="location-longitude">Longitude</label>
                <input
                  id="location-longitude"
                  type="number"
                  required
                  step="any"
                  min={-180}
                  max={180}
                  value={form.longitude}
                  onChange={(e) => updateField('longitude', e.target.value)}
                />
              </div>

              <div>
                <label htmlFor="location-release">Release Date and Time</label>
                <input
                  id="location-release"
                  type="datetime-local"
                  required
                  value={form.releaseDate}
                  onChange={(e) => updateField('releaseDate', e.target.value)}
                />
              </div>

              {error && <p role="alert">{error}</p>}

              <div>
                <button type="submit" disabled={saving}>
                  {saving ? 'Saving...' : 'Save Location'}
                </button>

                <button
                  type="button"
                  disabled={saving}
                  onClick={() => {
                    setShowForm(false)
                    setError('')
                  }}
                >
                  Cancel
                </button>
              </div>
            </form>
          </section>
        )}
      </main>
    </>
  )
}
