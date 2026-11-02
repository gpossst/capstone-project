import { sql } from 'drizzle-orm'
import {
  check,
  index,
  integer,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core'

const timestamp = (name: string) => integer(name, { mode: 'timestamp_ms' })

export const user = sqliteTable('user', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  venmoEmail: text('venmo_email'),
  role: text('role', { enum: ['user', 'admin'] })
    .notNull()
    .default('user'),
  emailVerified: integer('email_verified', { mode: 'boolean' })
    .notNull()
    .default(false),
  image: text('image'),
  createdAt: timestamp('created_at')
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: timestamp('updated_at')
    .notNull()
    .$defaultFn(() => new Date())
    .$onUpdate(() => new Date()),
})

export const session = sqliteTable(
  'session',
  {
    id: text('id').primaryKey(),
    expiresAt: timestamp('expires_at').notNull(),
    token: text('token').notNull().unique(),
    createdAt: timestamp('created_at')
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: timestamp('updated_at')
      .notNull()
      .$defaultFn(() => new Date())
      .$onUpdate(() => new Date()),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
  },
  (table) => [index('session_user_id_idx').on(table.userId)],
)

export const account = sqliteTable(
  'account',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: timestamp('access_token_expires_at'),
    refreshTokenExpiresAt: timestamp('refresh_token_expires_at'),
    scope: text('scope'),
    password: text('password'),
    createdAt: timestamp('created_at')
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: timestamp('updated_at')
      .notNull()
      .$defaultFn(() => new Date())
      .$onUpdate(() => new Date()),
  },
  (table) => [
    index('account_user_id_idx').on(table.userId),
    uniqueIndex('account_provider_idx').on(table.providerId, table.accountId),
  ],
)

export const verification = sqliteTable(
  'verification',
  {
    id: text('id').primaryKey(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: timestamp('expires_at').notNull(),
    createdAt: timestamp('created_at')
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: timestamp('updated_at')
      .notNull()
      .$defaultFn(() => new Date())
      .$onUpdate(() => new Date()),
  },
  (table) => [index('verification_identifier_idx').on(table.identifier)],
)

export const rateLimit = sqliteTable('rate_limit', {
  id: text('id').primaryKey(),
  key: text('key').notNull().unique(),
  count: integer('count').notNull(),
  lastRequest: integer('last_request').notNull(),
})

export const todos = sqliteTable('todos', {
  id: integer({ mode: 'number' }).primaryKey({ autoIncrement: true }),
  title: text().notNull(),
  createdAt: integer('created_at', { mode: 'timestamp' }).default(
    sql`(unixepoch())`,
  ),
})

export const locations = sqliteTable(
  'locations',
  {
    id: integer({ mode: 'number' }).primaryKey({ autoIncrement: true }),
    name: text('name').notNull(),
    description: text('description'),
    latitude: real('latitude').notNull(),
    longitude: real('longitude').notNull(),
    address: text('address'),
    type: text('type').notNull().default('location'),
    compensation: text('compensation', {
      enum: ['points', 'money', 'keychain'],
    })
      .notNull()
      .default('points'),
    releaseDate: timestamp('release_date').notNull(),
    createdAt: timestamp('created_at')
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: timestamp('updated_at')
      .notNull()
      .$defaultFn(() => new Date())
      .$onUpdate(() => new Date()),
  },
  (table) => [
    index('locations_release_date_idx').on(table.releaseDate),
    check(
      'locations_latitude_check',
      sql`${table.latitude} BETWEEN -90 AND 90`,
    ),
    check(
      'locations_longitude_check',
      sql`${table.longitude} BETWEEN -180 AND 180`,
    ),
  ],
)

export const locationVisits = sqliteTable(
  'location_visits',
  {
    id: integer({ mode: 'number' }).primaryKey({ autoIncrement: true }),
    locationId: integer('location_id')
      .notNull()
      .references(() => locations.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    visited: integer('visited', { mode: 'boolean' }).notNull().default(false),
    visitedAt: timestamp('visited_at'),
    createdAt: timestamp('created_at')
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: timestamp('updated_at')
      .notNull()
      .$defaultFn(() => new Date())
      .$onUpdate(() => new Date()),
  },
  (table) => [
    uniqueIndex('location_visits_user_location_idx').on(
      table.userId,
      table.locationId,
    ),
    index('location_visits_location_id_idx').on(table.locationId),
    check('location_visits_visited_check', sql`${table.visited} IN (0, 1)`),
  ],
)

export const trips = sqliteTable(
  'trips',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    latitude: real('latitude').notNull(),
    longitude: real('longitude').notNull(),
    distanceMeters: real('distance_meters').notNull().default(0),
    destinationId: integer('destination_id').references(() => locations.id, {
      onDelete: 'set null',
    }),
    accuracy: real('accuracy').notNull().default(100),
    version: integer('version').notNull().default(0),
    endedAt: timestamp('ended_at'),
    createdAt: timestamp('created_at')
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => [
    uniqueIndex('trips_active_user_idx')
      .on(table.userId)
      .where(sql`${table.endedAt} IS NULL`),
    check('trips_distance_check', sql`${table.distanceMeters} >= 0`),
    check('trips_latitude_check', sql`${table.latitude} BETWEEN -90 AND 90`),
    check(
      'trips_longitude_check',
      sql`${table.longitude} BETWEEN -180 AND 180`,
    ),
  ],
)

export const tripLocations = sqliteTable(
  'trip_locations',
  {
    tripId: text('trip_id')
      .notNull()
      .references(() => trips.id, { onDelete: 'cascade' }),
    locationId: integer('location_id')
      .notNull()
      .references(() => locations.id, { onDelete: 'cascade' }),
    distanceMeters: real('distance_meters').notNull(),
    cumulativeMeters: real('cumulative_meters').notNull(),
    points: integer('points').notNull(),
  },
  (table) => [
    uniqueIndex('trip_locations_trip_location_idx').on(
      table.tripId,
      table.locationId,
    ),
    check('trip_locations_distance_check', sql`${table.distanceMeters} >= 0`),
    check('trip_locations_points_check', sql`${table.points} >= 0`),
  ],
)

export const submissions = sqliteTable(
  'submissions',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    locationId: integer('location_id')
      .notNull()
      .references(() => locations.id, { onDelete: 'cascade' }),
    tripId: text('trip_id').references(() => trips.id),
    status: text('status', { enum: ['pending', 'accepted', 'rejected'] })
      .notNull()
      .default('pending'),
    latitude: real('latitude').notNull(),
    longitude: real('longitude').notNull(),
    accuracy: real('accuracy').notNull(),
    routeDistanceMeters: real('route_distance_meters').notNull().default(0),
    photoKey: text('photo_key').notNull().unique(),
    photoType: text('photo_type', {
      enum: ['image/jpeg', 'image/png', 'image/webp'],
    }).notNull(),
    reviewNote: text('review_note'),
    createdAt: timestamp('created_at')
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: timestamp('updated_at')
      .notNull()
      .$defaultFn(() => new Date())
      .$onUpdate(() => new Date()),
  },
  (table) => [
    index('submissions_user_created_idx').on(table.userId, table.createdAt),
    index('submissions_location_id_idx').on(table.locationId),
    index('submissions_trip_location_status_idx').on(
      table.tripId,
      table.locationId,
      table.status,
    ),
    check(
      'submissions_status_check',
      sql`${table.status} IN ('pending', 'accepted', 'rejected')`,
    ),
    check(
      'submissions_latitude_check',
      sql`${table.latitude} BETWEEN -90 AND 90`,
    ),
    check(
      'submissions_longitude_check',
      sql`${table.longitude} BETWEEN -180 AND 180`,
    ),
    check('submissions_accuracy_check', sql`${table.accuracy} >= 0`),
  ],
)

export const uploadRateLimits = sqliteTable('upload_rate_limits', {
  userId: text('user_id')
    .primaryKey()
    .references(() => user.id, { onDelete: 'cascade' }),
  count: integer('count').notNull(),
  windowStartedAt: timestamp('window_started_at').notNull(),
})

export const pointAwards = sqliteTable(
  'point_awards',
  {
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    locationId: integer('location_id')
      .notNull()
      .references(() => locations.id, { onDelete: 'restrict' }),
    points: integer('points').notNull(),
    earnedAt: timestamp('earned_at').notNull(),
    weekStart: timestamp('week_start').notNull(),
  },
  (table) => [
    uniqueIndex('point_awards_user_location_idx').on(
      table.userId,
      table.locationId,
    ),
    index('point_awards_week_idx').on(table.weekStart),
    check('point_awards_points_check', sql`${table.points} >= 0`),
  ],
)

export const weeklyRewards = sqliteTable(
  'weekly_rewards',
  {
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    weekStart: timestamp('week_start').notNull(),
    points: integer('points').notNull(),
    reward: text('reward').notNull().default('Weekly winner badge'),
  },
  (table) => [
    uniqueIndex('weekly_rewards_week_user_idx').on(
      table.weekStart,
      table.userId,
    ),
  ],
)

export const friendships = sqliteTable(
  'friendships',
  {
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    friendId: text('friend_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    requestedBy: text('requested_by')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    status: text('status', { enum: ['pending', 'accepted'] })
      .notNull()
      .default('pending'),
  },
  (table) => [
    uniqueIndex('friendships_pair_idx').on(table.userId, table.friendId),
    index('friendships_friend_idx').on(table.friendId),
    check('friendships_order_check', sql`${table.userId} < ${table.friendId}`),
    check(
      'friendships_requester_check',
      sql`${table.requestedBy} IN (${table.userId}, ${table.friendId})`,
    ),
    check(
      'friendships_status_check',
      sql`${table.status} IN ('pending', 'accepted')`,
    ),
  ],
)

export const routeSessions = sqliteTable('route_sessions', {
  id: text('id').primaryKey(),
  userId: text('user_id')
    .notNull()
    .references(() => user.id, { onDelete: 'cascade' }),
  locationId: integer('location_id')
    .notNull()
    .references(() => locations.id, { onDelete: 'cascade' }),
  startedAt: timestamp('started_at').notNull(),
  stoppedAt: timestamp('stopped_at'),
  distanceMeters: real('distance_meters').notNull().default(0),
})
