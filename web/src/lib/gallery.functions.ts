import { createServerFn } from '@tanstack/react-start'
import { and, desc, eq, lte } from 'drizzle-orm'
import { getDb } from '#/db'
import { locations, submissions } from '#/db/schema'

export const getAcceptedImages = createServerFn({ method: 'GET' })
  .validator((page: number) => {
    if (!Number.isSafeInteger(page) || page < 1 || page > 1000000) {
      throw new Error('Invalid gallery page.')
    }
    return page
  })
  .handler(async ({ data: page }) => {
    const rows = await getDb()
      .select({
        id: submissions.id,
        locationName: locations.name,
        createdAt: submissions.createdAt,
      })
      .from(submissions)
      .innerJoin(locations, eq(submissions.locationId, locations.id))
      .where(
        and(
          eq(submissions.status, 'accepted'),
          lte(locations.releaseDate, new Date()),
        ),
      )
      .orderBy(desc(submissions.createdAt), desc(submissions.id))
      .limit(25)
      .offset((page - 1) * 24)
    return { images: rows.slice(0, 24), hasNextPage: rows.length > 24 }
  })
