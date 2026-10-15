import { createServerFn } from '@tanstack/react-start'
import { and, asc, eq, inArray, lte, notExists } from 'drizzle-orm'
import { getDb } from '#/db'
import { locations, submissions } from '#/db/schema'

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
        latitude: locations.latitude,
        longitude: locations.longitude,
      })
      .from(locations)
      .where(
        and(
          lte(locations.releaseDate, new Date()),
          session
            ? notExists(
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
              )
            : undefined,
        ),
      )
      .orderBy(asc(locations.name))
  },
)
