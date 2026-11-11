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
} from 'drizzle-orm'
import { getDb } from '#/db'
import { locations, submissions, trips } from '#/db/schema'

import { getSession } from './auth.functions'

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
        compensation: locations.compensation,
        latitude: locations.latitude,
        longitude: locations.longitude,
      })
      .from(locations)
      .where(
        and(
          lte(locations.releaseDate, new Date()),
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
