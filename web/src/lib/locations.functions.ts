import { createServerFn } from '@tanstack/react-start'
import { asc, lte } from 'drizzle-orm'
import { getDb } from '#/db'
import { locations } from '#/db/schema'

export const getLocations = createServerFn({ method: 'GET' }).handler(
  async () => {
    return getDb()
      .select({
        id: locations.id,
        name: locations.name,
        description: locations.description,
        latitude: locations.latitude,
        longitude: locations.longitude,
      })
      .from(locations)
      .where(lte(locations.releaseDate, new Date()))
      .orderBy(asc(locations.name))
  },
)
