import { distanceMeters, validateCoordinates } from './submissions'

export const METERS_PER_POINT = 1609.344 / 100

export function validateTripPosition(value: unknown) {
  const data = value as
    | {
        latitude?: unknown
        longitude?: unknown
        accuracy?: unknown
      }
    | null
    | undefined
  if (
    !data ||
    !validateCoordinates(data.latitude, data.longitude) ||
    typeof data.accuracy !== 'number' ||
    !Number.isFinite(data.accuracy) ||
    data.accuracy < 0 ||
    data.accuracy > 100
  ) {
    throw new Error(
      'A GPS fix accurate to within 100 meters is required for trips.',
    )
  }
  return data as { latitude: number; longitude: number; accuracy: number }
}

export function validateTripUpdate(value: unknown) {
  const position = validateTripPosition(value)
  const tripId = (value as { tripId?: unknown }).tripId
  if (typeof tripId !== 'string' || !/^[a-f0-9-]{36}$/.test(tripId))
    throw new Error('Invalid trip.')
  return { ...position, tripId }
}

// Use the same query for totals and tests. EXISTS counts a trip/location once.
export const POINTS_TOTAL_SQL = `
  SELECT COALESCE(SUM(tl.points), 0) AS points
  FROM trip_locations tl JOIN trips t ON t.id = tl.trip_id
  WHERE t.user_id = ?1 AND EXISTS (
    SELECT 1 FROM submissions s WHERE s.trip_id = tl.trip_id
      AND s.location_id = tl.location_id AND s.user_id = t.user_id
      AND s.status = 'accepted'
  )`

// Correlate the account's points query with each public user so totals stay identical.
export const PUBLIC_USERS_SQL = `
  SELECT u.id, u.name, (${POINTS_TOTAL_SQL.replace('?1', 'u.id')}) AS points
  FROM user u`

export const LEADERBOARD_SQL = `${PUBLIC_USERS_SQL}
  ORDER BY points DESC, u.name COLLATE NOCASE ASC, u.id ASC LIMIT 10`

export const SNAPSHOT_TRIP_LOCATION_SQL = `
  INSERT INTO trip_locations (trip_id, location_id, distance_meters, cumulative_meters, points)
  SELECT id, ?2,
    distance_meters - COALESCE((SELECT MAX(cumulative_meters) FROM trip_locations WHERE trip_id = ?1), 0),
    distance_meters,
    CAST((distance_meters - COALESCE((SELECT MAX(cumulative_meters) FROM trip_locations WHERE trip_id = ?1), 0)) / ${METERS_PER_POINT} + 0.000000001 AS INTEGER)
  FROM trips WHERE id = ?1 AND user_id = ?3
  ON CONFLICT(trip_id, location_id) DO NOTHING`

export const SUBMISSION_REWARD_SQL = `
  WITH mileage AS (
    SELECT COALESCE(tl.distance_meters, t.distance_meters - COALESCE(
      (SELECT MAX(cumulative_meters) FROM trip_locations WHERE trip_id = t.id), 0
    )) AS distance_meters, tl.points AS saved_points
    FROM trips t LEFT JOIN trip_locations tl ON tl.trip_id = t.id AND tl.location_id = ?3
    WHERE t.id = ?1 AND t.user_id = ?2
  )
  SELECT distance_meters,
    COALESCE(saved_points, CAST(distance_meters / ${METERS_PER_POINT} + 0.000000001 AS INTEGER)) AS points,
    EXISTS(SELECT 1 FROM submissions WHERE trip_id = ?1 AND user_id = ?2
      AND location_id = ?3 AND status = 'accepted') AS already_earned
  FROM mileage`

export async function getTripReward(
  db: D1Database,
  userId: string,
  tripId: string,
  locationId: number,
) {
  const reward = await db
    .prepare(SUBMISSION_REWARD_SQL)
    .bind(tripId, userId, locationId)
    .first<{
      distance_meters: number
      points: number
      already_earned: number
    }>()
  if (!reward) throw new Error('Trip is unavailable. Refresh and try again.')
  return {
    points: reward.already_earned ? 0 : reward.points,
    distanceMeters: reward.distance_meters,
    alreadyEarned: Boolean(reward.already_earned),
  }
}

type VisitedSubmission = {
  locationId: number
  locationName: string
  status: string
  tripId: string | null
  points: number | null
  awardedPoints?: number | null
}

export function summarizeVisitedLocations(submissions: VisitedSubmission[]) {
  const places = new Map<number, { id: number; name: string; points: number }>()
  const countedTrips = new Set<string>()
  for (const submission of submissions) {
    if (submission.status !== 'accepted') continue
    const place = places.get(submission.locationId) ?? {
      id: submission.locationId,
      name: submission.locationName,
      points: 0,
    }
    const key = `${submission.tripId}:${submission.locationId}`
    if (submission.awardedPoints !== undefined) {
      place.points = submission.awardedPoints ?? 0
    } else if (submission.tripId && !countedTrips.has(key)) {
      place.points += submission.points ?? 0
      countedTrips.add(key)
    }
    places.set(place.id, place)
  }
  return [...places.values()]
}

export async function recordPosition(
  db: D1Database,
  userId: string,
  data: ReturnType<typeof validateTripPosition>,
  tripId: string,
) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const trip = await db
      .prepare(
        'SELECT * FROM trips WHERE user_id = ? AND id = ? AND ended_at IS NULL',
      )
      .bind(userId, tripId)
      .first<{
        id: string
        latitude: number
        longitude: number
        distance_meters: number
        version: number
      }>()
    if (!trip) throw new Error('Start a trip before recording mileage.')
    const distance = distanceMeters(
      trip.latitude,
      trip.longitude,
      data.latitude,
      data.longitude,
    )
    // Ignore fixes inside their accuracy radius to limit stationary GPS drift.
    if (distance < Math.max(5, data.accuracy)) return trip
    const updated = await db
      .prepare(
        `UPDATE trips SET latitude = ?, longitude = ?,
      distance_meters = distance_meters + ?, version = version + 1
      WHERE id = ? AND user_id = ? AND version = ? AND ended_at IS NULL RETURNING *`,
      )
      .bind(
        data.latitude,
        data.longitude,
        distance,
        trip.id,
        userId,
        trip.version,
      )
      .first<typeof trip>()
    if (updated) return updated
  }
  throw new Error('Trip changed while recording your location. Try again.')
}
