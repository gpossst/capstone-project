
import { createServerFn } from '@tanstack/react-start'
import { and, asc, eq, notExists } from 'drizzle-orm'
import { getDb } from '#/db'
import {
    locations,
    locationVisits,
    submissions,
    tripLocations,
    pointAwards,
    routeSessions,
} from '#/db/schema'
import { requireAdmin } from './auth.functions'
import { COMPENSATION_LABELS } from './compensation'
import type { Compensation } from './compensation'


/**
 * Admin Location Management
 *
 * Protected server functions for listing, creating, and
 * updating VT Bounty locations.
 *
 * These functions do not change the public map's query logic.
 */

type LocationInput = {
    name: string
    description: string
    address: string
    type: string
    compensation: Compensation
    latitude: number
    longitude: number
    releaseDate: string
}

type UpdateLocationInput = LocationInput & {
    id: number
}

/**
 * Validate location data on the server.
 *
 * Client-side validation alone is insufficient because
 * callers can submit requests without using our form.
 */
function validateLocation(data: LocationInput) {
    const name = data.name.trim()
    const type = data.type.trim()
    const releaseDate = new Date(data.releaseDate)

    if (!name || name.length > 150) {
        throw new Error('Name must be between 1 and 150 characters.')
    }

    if (!type || type.length > 100) {
        throw new Error('Location type is required (max 100 characters).')
    }

    if (!Object.hasOwn(COMPENSATION_LABELS, data.compensation)) {
        throw new Error('Choose a valid compensation type.')
    }

    if (
        typeof data.description !== 'string' ||
        data.description.length > 2000 ||
        typeof data.address !== 'string' ||
        data.address.length > 500
    ) {
        throw new Error('Description or address is too long.')
    }

    if (
        !Number.isFinite(data.latitude) ||
        data.latitude < -90 ||
        data.latitude > 90
    ) {
        throw new Error('Latitude must be between -90 and 90.')
    }

    if (
        !Number.isFinite(data.longitude) ||
        data.longitude < -180 ||
        data.longitude > 180
    ) {
        throw new Error('Longitude must be between -180 and 180.')
    }

    if (!Number.isFinite(releaseDate.getTime())) {
        throw new Error('A valid release date is required.')
    }

    return {
        name,
        description: data.description.trim() || null,
        address: data.address.trim() || null,
        type,
        compensation: data.compensation,
        latitude: data.latitude,
        longitude: data.longitude,
        releaseDate,
    }
}

/**
 * Return every location, including unreleased locations.
 *
 * Unlike the public getLocations() function, this does not
 * filter locations based on release date or submissions.
 */
export const getAdminLocations = createServerFn({
    method: 'GET',
}).handler(async () => {
    await requireAdmin()

    const records = await getDb()
        .select()
        .from(locations)
        .orderBy(asc(locations.name))

    return records
})

/**
 * Create a new bounty location.
 *
 * Requires an administrator and validates every field
 * before inserting the new record.
 */
export const createAdminLocation = createServerFn({
    method: 'POST',
})
    .inputValidator((data: LocationInput) => data)
    .handler(async ({ data }) => {
        await requireAdmin()

        const values = validateLocation(data)

        const [created] = await getDb()
            .insert(locations)
            .values(values)
            .returning({ id: locations.id })

        return { id: created.id }
    })

/**
 * Update an existing location.
 *
 * Only the requested location is modified. An invalid
 * or nonexistent location ID produces an error.
 */
export const updateAdminLocation = createServerFn({
    method: 'POST',
})
    .inputValidator((data: UpdateLocationInput) => data)
    .handler(async ({ data }) => {
        await requireAdmin()

        if (!Number.isSafeInteger(data.id) || data.id <= 0) {
            throw new Error('Invalid location ID.')
        }

        const values = validateLocation(data)

        const [updated] = await getDb()
            .update(locations)
            .set(values)
            .where(eq(locations.id, data.id))
            .returning({ id: locations.id })

        // Preserve runtime protection when the database returns no rows.
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
        if (!updated) {
            throw new Error('Location not found.')
        }

        return { id: updated.id }
    })



/**
 * Delete an unused bounty location.
 *
 * This operation is restricted to administrators.
 *
 * To protect important research and application data,
 * a location cannot be deleted if it has:
 * - User photo submissions
 * - Recorded location visits
 * - Associated trip-location records
 *
 * The related-record checks are included directly in the
 * DELETE query to prevent a separate check/delete race.
 */
export const deleteAdminLocation = createServerFn({
    method: 'POST',
})
    .inputValidator((data: { id: number }) => data)
    .handler(async ({ data }) => {
        // Verify administrator authorization before accessing data.
        await requireAdmin()

        // Reject missing, invalid, or negative location IDs.
        if (!Number.isSafeInteger(data.id) || data.id <= 0) {
            throw new Error('Invalid location ID.')
        }

        const db = getDb()

        // Delete only when the location has no related records.
        const [deleted] = await db
            .delete(locations)
            .where(
                and(
                    eq(locations.id, data.id),

                    // Protect existing photo submissions.
                    notExists(
                        db
                            .select({ id: submissions.id })
                            .from(submissions)
                            .where(eq(submissions.locationId, locations.id)),
                    ),

                    // Preserve scoring history and routes that are still in use.
                    notExists(
                        db.select({ userId: pointAwards.userId }).from(pointAwards)
                            .where(eq(pointAwards.locationId, locations.id)),
                    ),
                    notExists(
                        db.select({ id: routeSessions.id }).from(routeSessions)
                            .where(eq(routeSessions.locationId, locations.id)),
                    ),

                    // Protect recorded user visits.
                    notExists(
                        db
                            .select({ id: locationVisits.id })
                            .from(locationVisits)
                            .where(eq(locationVisits.locationId, locations.id)),
                    ),

                    // Protect historical trip-location records.
                    notExists(
                        db
                            .select({ tripId: tripLocations.tripId })
                            .from(tripLocations)
                            .where(eq(tripLocations.locationId, locations.id)),
                    ),
                ),
            )
            .returning({ id: locations.id })

        // Preserve runtime protection for missing or protected locations.
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
        if (!deleted) {
            throw new Error(
                'Location could not be deleted. It may not exist ' +
                'or may have associated submissions, visits, ' +
                'or trip history.',
            )
        }

        // Return the deleted location ID for confirmation.
        return { id: deleted.id }
    })
