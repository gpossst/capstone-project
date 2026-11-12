import { createServerFn } from '@tanstack/react-start'
import {
  and,
  asc,
  eq,
  exists,
  inArray,
  isNull,
  lte,
  notExists,
  or,
  sql,
} from 'drizzle-orm'
import { getDb } from '#/db'
import { locations, submissions, trips } from '#/db/schema'

import { getSession } from './auth.functions'

import type { Compensation } from './compensation'

export const getLocations = createServerFn({ method: 'GET' }).handler(
  async () => {
    const session = await getSession()
    const db = getDb()
    return db
      .select({
        id: locations.id,
        name: locations.name,
        description: locations.description,
        address: locations.address,
        type: locations.type,
        // The money prize goes to the first accepted photo; after that it's points only.
        // Drizzle drops table prefixes in select SQL, so qualify columns by hand.
        compensation: sql<Compensation>`CASE WHEN locations.compensation = 'money'
          AND EXISTS (SELECT 1 FROM submissions s WHERE s.location_id = locations.id
            AND s.status = 'accepted')
          THEN 'points' ELSE locations.compensation END`,
        // Photos still in review; any of them could win the money if accepted.
        pendingCount: sql<number>`(SELECT COUNT(*) FROM submissions p
          WHERE p.location_id = locations.id AND p.status = 'pending')`.mapWith(Number),
        latitude: locations.latitude,
        longitude: locations.longitude,
        releaseDate: locations.releaseDate,
      })
      .from(locations)
      .where(
        and(
          lte(locations.releaseDate, new Date()),
          // Hide places this user already photographed, unless it's their current trip.
          session
            ? or(
              exists(
                db
                  .select({ id: trips.id })
                  .from(trips)
                  .where(
                    and(
                      eq(trips.userId, session.user.id),
                      isNull(trips.endedAt),
                      eq(trips.destinationId, locations.id),
                    ),
                  ),
              ),
              notExists(
                db
                  .select({ id: submissions.id })
                  .from(submissions)
                  .where(
                    and(
                      eq(submissions.userId, session.user.id),
                      eq(submissions.locationId, locations.id),
                      inArray(submissions.status, ['pending', 'accepted']),
                    ),
                  ),
              ),
            )
            : undefined,
        ),
      )
      .orderBy(asc(locations.name))
  },
)
