import { distanceMeters, validateCoordinates } from './submissions'

export const METERS_PER_POINT = 1609.344 / 100

// 2 miles = 200 points, the most one trip can quote.
export const MAX_QUOTE_METERS = 2 * 1609.344

export function estimatePoints(meters: number) {
  return Math.floor(meters / METERS_PER_POINT + 0.000000001)
}

export function validateTripPosition(value: unknown, maxAccuracy = 100) {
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
    data.accuracy > maxAccuracy
  ) {
    throw new Error(
      `A GPS fix accurate to within ${maxAccuracy} meters is required for trips.`,
    )
  }
  return data as { latitude: number; longitude: number; accuracy: number }
}

export function validateTripStart(value: unknown) {
  const position = validateTripPosition(value, 1000)
  const locationId = (value as { locationId?: unknown }).locationId
  if (
    typeof locationId !== 'number' ||
    !Number.isSafeInteger(locationId) ||
    locationId <= 0
  )
    throw new Error('Invalid destination.')
  return {
    latitude: position.latitude,
    longitude: position.longitude,
    accuracy: position.accuracy,
    locationId,
  }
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

// Freeze a destination quote at start; retries cannot replace it with a larger quote.
export const QUOTE_TRIP_LOCATION_SQL = `
  INSERT INTO trip_locations (trip_id, location_id, distance_meters, cumulative_meters, points)
  SELECT id, ?2, ?4, 0, ?5 FROM trips
  WHERE id = ?1 AND user_id = ?3 AND ended_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM submissions WHERE trip_id = ?1 AND location_id = ?2 AND user_id = ?3)
  ON CONFLICT(trip_id, location_id) DO NOTHING`

export async function quoteTripDestination(
  db: D1Database,
  userId: string,
  tripId: string,
  position: ReturnType<typeof validateTripStart>,
) {
  const location = await db
    .prepare(
      'SELECT latitude, longitude FROM locations WHERE id = ? AND release_date <= ?',
    )
    .bind(position.locationId, Date.now())
    .first<{ latitude: number; longitude: number }>()
  if (!location) throw new Error('Location is unavailable.')
  // Starts beyond the cap still earn the capped quote; speed checks use it too.
  const meters = Math.min(
    MAX_QUOTE_METERS,
    distanceMeters(
      position.latitude,
      position.longitude,
      location.latitude,
      location.longitude,
    ),
  )
  await db
    .prepare(QUOTE_TRIP_LOCATION_SQL)
    .bind(tripId, position.locationId, userId, meters, estimatePoints(meters))
    .run()
  const reward = await getTripReward(db, userId, tripId, position.locationId)
  if (!reward.quoted)
    throw new Error('Trip is unavailable. Start a trip and try again.')
  await db
    .prepare(
      'UPDATE trips SET destination_id = ? WHERE id = ? AND user_id = ? AND ended_at IS NULL',
    )
    .bind(position.locationId, tripId, userId)
    .run()
  return reward
}

// ~13 mph straight-line (~17 mph on real streets): a fast bike, not a car.
export const MAX_TRIP_SPEED_MPS = 6

// Arriving faster than the cap zeroes the quote, so the review trigger awards 0.
// ponytail: average speed from trip start only; driving then waiting still passes.
// Per-fix speed needs a last-fix timestamp column and fixes the app actually sends.
export const VOID_FAST_TRIP_SQL = `
  UPDATE trip_locations SET points = 0
  WHERE trip_id = ?1 AND location_id = ?2 AND points > 0
    AND distance_meters > ?3 * MAX(1, (?4 - (SELECT created_at FROM trips WHERE id = ?1)) / 1000.0)`

export async function voidFastTrip(
  db: D1Database,
  tripId: string,
  locationId: number,
  now = Date.now(),
) {
  const result = await db
    .prepare(VOID_FAST_TRIP_SQL)
    .bind(tripId, locationId, MAX_TRIP_SPEED_MPS, now)
    .run()
  return result.meta.changes > 0
}

export const SUBMISSION_REWARD_SQL = `
  SELECT COALESCE(tl.distance_meters, 0) AS distance_meters,
    COALESCE(tl.points, 0) AS points,
    tl.trip_id IS NOT NULL AS quoted,
    EXISTS(SELECT 1 FROM point_awards WHERE user_id = ?2 AND location_id = ?3)
      AS already_earned
  FROM trips t LEFT JOIN trip_locations tl ON tl.trip_id = t.id AND tl.location_id = ?3
  WHERE t.id = ?1 AND t.user_id = ?2`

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
      quoted: number
      already_earned: number
    }>()
  if (!reward) throw new Error('Trip is unavailable. Refresh and try again.')
  return {
    points: reward.already_earned ? 0 : reward.points,
    distanceMeters: reward.distance_meters,
    alreadyEarned: Boolean(reward.already_earned),
    quoted: Boolean(reward.quoted),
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
        destination_id: number | null
        accuracy: number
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
    if (trip.accuracy <= 100 && distance < Math.max(5, data.accuracy))
      return trip
    const updated = await db
      .prepare(
        `UPDATE trips SET latitude = ?, longitude = ?,
      distance_meters = distance_meters + ?, accuracy = ?, version = version + 1
      WHERE id = ? AND user_id = ? AND version = ? AND ended_at IS NULL RETURNING *`,
      )
      .bind(
        data.latitude,
        data.longitude,
        // A rough starting point is not evidence of distance traveled.
        trip.accuracy > 100 ? 0 : distance,
        data.accuracy,
        trip.id,
        userId,
        trip.version,
      )
      .first<typeof trip>()
    if (updated) return updated
  }
  throw new Error('Trip changed while recording your location. Try again.')
}
