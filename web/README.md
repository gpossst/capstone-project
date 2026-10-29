# Capstone web

TanStack Start + React, Better Auth email/password authentication, and Drizzle over Cloudflare D1. Local development runs in the Workers runtime and connects to the configured remote D1 database (`remote: true` in `wrangler.jsonc`). Local app writes affect that database.

## TODO

Admins create locations and give each a release date in the admin app. Once a location is released, users must be physically at it to upload a submission, and each submission belongs to that location. Admins review the submissions.

### Product and launch

- [ ] Redesign the app.
- [x] Add mileage-based scoring: 1 point per completed 0.01 mile traveled during a route, awarded on photo acceptance once per user/location.
- [x] Add a leaderboard with weekly/all-time rankings, personal rank outside the top ten, overtake targets, and weekly winner badges.
- [ ] Populate locations and their release dates, and test the release schedule.

### Admin functionality

- [x] Admin role: plain `role` column on `user`, defaulting to `user`. Every admin server operation checks the current database role.
- [x] Submission review at `/admin/submissions`, sharing authentication and D1. The admin dashboard links to locations and submission review.
- [x] Document a one-off SQL bootstrap for the first admin below.
- [x] Location CRUD and map picker at `/admin/locations`, integrated from `main`.
- [ ] Decide each location's submission radius (one global value, or a `radius_meters` column per location).
- [x] Submission review: filter by location or status, view private photos, and accept or reject pending submissions with an optional note.
- [ ] Users: list, search, change role, ban/delete.

### Submissions (completed)

- [x] Require users to be logged in before uploading.
- [x] Create a `submissions` table linking each photo submission to its user and location marker.
- [x] Show an upload button within 100 feet (30.48 meters) of a released marker and verify proximity on the server.
- [x] Validate photo types and sizes and store uploads privately in R2.
- [x] Resize and compress photos before upload, preferring WebP with a JPEG fallback.
- [x] Rate-limit each user to five upload attempts per ten minutes, including failed attempts.
- [x] Show users their own photos, submission statuses, and review notes on `/account`.
- [x] Test authentication, proximity, unreleased markers, private photo access, image optimization, and rate limiting.

User submissions and admin review are implemented.

### Location visits (cleaned up)

- [x] Use submission statuses to determine which locations remain on each user's map: pending or accepted submissions hide the marker; rejected submissions allow it to return when no pending or accepted submission remains.
- [x] Keep submission history and allow multiple rejected submissions for the same location.
- [x] Show submission statuses and review notes on `/account`.

### Cleanup and quality

- [ ] Show `address` and `type` in popups; `getLocations` currently selects only name, description, and coordinates.
- [ ] Drop the starter `todos` table.
- [ ] Render TanStack devtools only in development (`__root.tsx` renders them unconditionally).
- [ ] Email verification and password reset (needs an email provider).
- [x] Tests: admin authorization (anonymous/non-admin requests get 401/403 from every admin data or mutation function), private photo access, review conflicts, and role revocation.

## Local setup

```sh
npm install
cp .dev.vars.example .dev.vars
# Generate a secret with openssl rand -base64 32 and put it in .dev.vars.
npx wrangler login
npm run db:migrate:remote
npm run dev
```

Set `BETTER_AUTH_URL=http://localhost:3000` and a random `BETTER_AUTH_SECRET` of at least 32 characters. Keep `.dev.vars` private. Use the same hostname in your browser as in `BETTER_AUTH_URL`.

The map at `/` is public. `/signup` creates an account and signs in, `/login` signs in, and `/account` checks the session on the server before rendering. Auth endpoints live at `/api/auth/*`. Sign-out revokes the stored session. Passwords require 12–128 characters and are hashed by Better Auth. Sessions last seven days, refresh daily, and use HttpOnly cookies (Secure on HTTPS). Better Auth's origin/CSRF checks remain enabled. Rate limiting is enabled with D1 storage so counters persist across Workers isolates.

For private server functions, call `requireSession()` from `src/lib/auth.functions.ts` inside the handler, and scope database queries to the returned user ID. A route guard alone does not authorize API access.

Email verification, password reset emails, and social login are not configured; they need an email delivery service or OAuth credentials. Accounts currently work without verified email.

## Database changes

The map loads released locations from D1 and shows a marker with a name and description popup for each. Seed ten fictional sample locations around Blacksburg with `npm run db:seed:remote` (or `npm run db:seed` for local D1). The seed can be rerun without duplicating matching sample locations.

Edit `src/db/schema.ts`, then:

```sh
npm run db:generate
npm run db:migrate:remote
```

Commit the generated `drizzle/` SQL and metadata. D1 does not support interactive transactions; the Better Auth Drizzle adapter has transactions disabled. Existing starter `todos` schema is retained.

`locations` stores a name, optional description and address, required latitude/longitude, a type (default `location`), and a required release date. Coordinates are decimal degrees, with database checks for valid ranges. Release dates and created/updated timestamps use UTC Unix milliseconds; Drizzle reads and writes them as JavaScript `Date` values. Created/updated timestamps are populated by Drizzle, so raw SQL inserts must supply them.

`location_visits` stores each user's visit status separately, with one row per user/location, `visited` defaulting to false, and an optional `visitedAt` timestamp. A missing row also means unvisited. Set `visitedAt` when marking a location visited, and clear it when resetting the status. Deleting a user or location removes its associated visit records. Scope visit queries and updates to the authenticated user ID.

## Cloudflare deployment

```sh
npx wrangler login
npx wrangler d1 create capstone-db
```

The current database is already configured in `wrangler.jsonc`; skip creation if using it. When creating a replacement, update the existing `DB` binding's `database_id` rather than adding another binding. The `DB` binding is used by Drizzle. Set your production origin and secret:

```sh
npx wrangler secret put BETTER_AUTH_SECRET
npx wrangler secret put BETTER_AUTH_URL
npm run db:migrate:remote
npm run deploy
```

Use a fresh production secret and an HTTPS origin for `BETTER_AUTH_URL` (for example, your custom domain). Remote migrations and deployment affect the configured Cloudflare account. To use an isolated local database, set `remote: false` and run `npm run db:migrate`; local migration does not need credentials. Run `npm run cf:types` after changing bindings.

## Validation

```sh
npm run typecheck
npm run lint
npm run build
# With npm run dev running and migrations applied to the configured database:
npm run test:auth
```

The auth integration test targets localhost only. It covers anonymous access, protected-page redirects, password validation, sign-up, D1-backed sessions, invalid credentials, sign-in, CSRF rejection, and session revocation. Each run leaves a uniquely named test account in the configured D1 database, including remote D1 when `remote: true`.

References: [Better Auth TanStack integration](https://better-auth.com/docs/integrations/tanstack), [Drizzle D1](https://orm.drizzle.team/docs/connect-cloudflare-d1), [Cloudflare TanStack Start](https://developers.cloudflare.com/workers/framework-guides/web-apps/tanstack-start/).

## Location photo submissions

The map's **Use my location** control starts a high-accuracy location watcher. Within 100 feet of a released marker, the user sees **Upload a photo** (or a sign-in link). If multiple markers qualify, the user chooses the marker. Uploading requests a fresh GPS fix and the server checks the distance again. The browser accepts JPEG, PNG, and WebP photos up to 20 MiB, resizes the longest side to at most 2,048 pixels without upscaling, and compresses at quality 0.82 to WebP (JPEG fallback when WebP encoding is unavailable). Already-small originals are kept when re-encoding would increase their size. The server still validates photo signatures and enforces a 10 MiB upload limit. Optimization runs before requesting the fresh GPS fix. Direct API uploads retain the existing JPEG/PNG/WebP support; browser optimization is not a server-side enforcement rule. Each upload starts as `pending`. Locations with any pending or accepted submission by the current user are hidden from their map. Rejected submissions remain in history and allow the marker to return, provided no pending or accepted submission remains. Multiple rejected submissions for the same user and location are allowed. The account page shows the owner's photos, marker names, dates, statuses (`pending`, `accepted`, `rejected`), and any review note.

The `submissions` table references the authenticated user and the marker (`locations`). It records the private object key, photo type, submitted coordinates/accuracy, status, review note, and timestamps. Photo requests require an active session and ownership or a current admin role; the bucket should remain private. Browser coordinates can be spoofed: proximity is a deterrent, and admin review is still the evidence check. Admins review pending submissions at `/admin/submissions`.

Before running against the configured remote database or deploying:

```sh
# Create once in the same Cloudflare account as the Worker:
npx wrangler r2 bucket create capstone-submissions
npm run db:migrate:remote
npm run deploy
```

`SUBMISSIONS_BUCKET` in `wrangler.jsonc` uses the `capstone-submissions` R2 bucket. Wrangler emulates R2 locally during development. D1 still uses the configured remote binding by default; for isolated development, set that binding's `remote` to `false`, then run `npm run db:migrate` and `npm run db:seed`. Production R2 provisioning and remote migration are separate from building this branch.

```sh
npm run test:submissions
```

### Isolated integration checks

These commands use `tests/wrangler.jsonc` and isolated local D1/R2 storage, with a public test-only auth secret and port 3001. They do not use the remote D1 binding or production R2 bucket. Never deploy this test configuration.

```sh
npm run db:setup:test
npm run dev:test
# In another terminal:
npm run test:submissions:integration
AUTH_TEST_ORIGIN=http://localhost:3001 npm run test:auth
```

Integration checks exercise authentication, invalid/out-of-range uploads, unreleased markers, real local R2 retrieval, owner-only photo access, account history, and cross-user isolation. Test accounts and photos remain in `.wrangler/submissions-test`. Unit tests run without a dev server.

Uploads require a valid server-side login session before input validation or storage access. Each user gets five upload attempts in a ten-minute window, starting with their first attempt; failed attempts count. A separate D1 `upload_rate_limits` table reserves each attempt with an atomic upsert, so parallel requests and separate Workers share the limit. Rejected requests return HTTP 429 with a message showing how long to wait. Rejections do not extend the window, and Better Auth counter cleanup cannot reset upload limits. Apply the included database migration before deploying this change.

## Admin dashboard

Upstream migrations `0000`–`0005` are unchanged; our pending migrations now follow them as `0006`–`0008`. The role migration is `0005_add_user_role.sql`. For local test storage created with the provisional migration names, move `.wrangler/submissions-test` aside as a backup before running `npm run db:setup:test` to recreate the isolated test database with the merged migration history.

Apply all migrations before using `/admin`. Accounts default to `user`; public sign-up cannot grant admin access. After the first administrator signs up, promote that account using an exact email match in D1:

```sql
UPDATE user SET role = 'admin' WHERE email = 'your-admin@example.com';
```

Run the SQL against the intended database using Wrangler D1 execute (use `--local` for local development, or `--remote` for production). To revoke access, set `role = 'user'`. Authorization reads the current D1 role on every admin operation and private photo request, so existing sessions lose access immediately. The account page links administrators to `/admin`, which links to both location management and submission review. No user/role management UI is included.

The dashboard defaults to pending submissions and filters by status and location. Administrators can open the full private photo and accept or reject with an optional note visible on the submitter's account page. Only pending submissions can be reviewed; a competing review cannot overwrite a saved decision. Existing map behavior uses the decision automatically: pending/accepted photos hide the marker for that user, while rejected photos permit another attempt.

Location management at `/admin/locations` comes from the merged admin dashboard. The submission-review location list contains only IDs and names for filtering; location editing and deletion remain in the location-management page. Deletion also preserves point awards and route sessions.

Admin tests use the same isolated local test server as submission integration checks:

```sh
npm run test:admin
npm run db:setup:test
npm run dev:test
# In another terminal:
npm run test:admin:integration
```

These integration checks create test accounts, promote/demote a test administrator, and leave test locations and submissions in isolated local storage. They never change remote D1 or production R2.

## Friends and public profiles

`/friends` lets signed-in users find people by name, send or cancel requests, accept or decline incoming requests, and remove friends. Friendships require acceptance; only their participants can change them. The ranking includes the current user and accepted friends, ordered by total awarded points with shared ranks for ties.

Public profiles at `/profiles/:userId` show name, total awarded points, a count of distinct released places with accepted submissions, and those places. Signed-in visitors can compare shared places and places visited by only one person. Emails, submission photos, review notes, and coordinates are not included. Pending/rejected submissions and unreleased places do not appear in visit counts or comparisons. Public leaderboard names link to profiles.

Apply the checked-in migrations before using these pages. Run `npm run test:social` for request authorization, schema constraints, visit counting, comparisons, and tied rankings.

## Leaderboard and weekly rewards

`/leaderboard` is public and linked from the map and account page. It shows the top ten, plus the signed-in user's rank even outside that list, and the points needed to strictly exceed the nearest opponent's score (including ties). It also translates that gap into miles of approved route distance. Equal scores share a rank; user IDs provide stable display ordering only.

**Scoring is 1 point per completed 0.01 mile traveled during an active route** (100 points per mile, rounded down per accepted location). Weeks reset Monday at 00:00 UTC; weekly winners receive a permanent badge. Only accepted submissions score. A database trigger records the award atomically with admin approval; a unique user/location index prevents duplicate points. New approvals count in the approval week, including photos submitted earlier. Historical fixed-point awards and weekly badges are preserved; their mileage cannot be reconstructed. The current map uses stopped routes for scoring. Legacy trip uploads remain supported and use their saved trip-location points; uploads without either mileage source earn zero points. Zero-point acceptances reserve the location against repeat scoring and cannot win a weekly badge.

Weekly rankings use date windows; resets never erase lifetime points. The leaderboard refreshes at the weekly boundary while open. On the first leaderboard request after a week ends, completed scored weeks are finalized, with every tied first-place player receiving a persistent badge. Missed weeks are caught up, empty weeks have no winners, and repeat/concurrent requests cannot duplicate rewards. Badges do not add leaderboard points. Latest winners and the current user's reward history appear on the leaderboard. Reward delivery is an in-app badge; there is no external prize fulfillment or scheduled job.

Apply all included D1 migrations before using the leaderboard. Point/reward tables are in `0006_large_rogue.sql`; the legacy backfill is in `0007_leaderboard_scoring.sql`. `0008_mileage_scoring.sql` adds route sessions, snapshots distance on submissions, and replaces the approval trigger with mileage scoring. Remote migrations and deployment have not been run as part of this change.

```sh
npm run test:leaderboard
```

The backfill preserves existing accepted trip totals in the common point ledger. The account, both public-profile URLs, leaderboard, and friend rankings read that same ledger. New awards retain the once-per-user/location rule.

Tests cover personal rank below tenth place, overtake gaps, ties, zero-point players, exact UTC rollover, all-time preservation, reward catch-up/idempotency, duplicate review protection, and migration backfill.


### Route mileage

Signed-in users choose a map destination and select **Start routing**. GPS samples count only while that route is active; **Stop routing** freezes the trace and saves the server-calculated distance. The next photo uploaded for that destination uses the stopped route. Starting another route for the same destination replaces the selected route after it stops; distances from separate routes are not combined. Photos still require proximity to the marker and admin approval; stopping alone does not award points. Walking directions and the map follow the user while routing.

The live counter and server both sum GPS segments, including turns and return journeys. Samples worse than 50 meters accuracy, movement below the larger reported accuracy (minimum 5 meters), gaps over 60 seconds, and jumps over 60 meters/second do not add distance. Routes are limited to 12 hours and 10,000 samples, collected at most once every five seconds. The server validates sample ordering and timestamps against the authenticated route's start and stop; a route belongs to one user and destination. Stop retries return the original saved result. Browser GPS remains user-supplied and is not proof against location spoofing.

Active traces and saved route IDs recover on reload in the same tab using session storage. Keep the page open while traveling; background throttling or lost GPS can leave uncounted gaps. **Discard route** clears an unfinished local trace. Raw GPS traces are sent at Stop for calculation but are not stored in D1; D1 retains session timing and total distance. Mileage is copied into the submission at upload so later route changes cannot alter its award.

## Accepted image gallery

`/gallery` is public and linked from the map and account page. It shows accepted submissions at released locations, newest first, in pages of 24. Each image shows its location and submission date; opening it provides a full-size, shareable photo URL. Pending/rejected submissions, unreleased locations, uploader details, review notes, and submitted coordinates are excluded from gallery data. The upload form tells contributors that accepted photos become public.

The R2 bucket stays private. `/api/gallery/:id/photo` checks approval and location release on every request and returns `404` for unavailable photos. Responses use `no-store` so later status or release changes take effect on subsequent requests. Existing `/api/submissions/:id/photo` access remains restricted to owners and administrators. No gallery migration or public bucket configuration is required.

`npm run test:submissions:integration` covers anonymous gallery/photo access, private pending/rejected images, unreleased locations, approval changes, missing photos, invalid pagination, and the rendered gallery page using the isolated local test setup above.
