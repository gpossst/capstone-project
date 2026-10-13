# Capstone web

TanStack Start + React, Better Auth email/password authentication, and Drizzle over Cloudflare D1. Local development runs in the Workers runtime and connects to the configured remote D1 database (`remote: true` in `wrangler.jsonc`). Local app writes affect that database.

## TODO

Admins create locations and give each a release date in the admin app. Once a location is released, users must be physically at it to upload a submission, and each submission belongs to that location. Admins review the submissions.

### Admin app

- [ ] Admin role: Better Auth `admin` plugin (adds `role`, banning, impersonation) or a plain `role` column on `user`. Add a `requireAdmin()` helper next to `requireSession()` and call it in every admin server function.
- [ ] Decide on shape: `/admin/*` routes in this app (simplest, shares auth and D1) or a separate Worker bound to the same D1 database.
- [ ] Bootstrap the first admin (one-off SQL or script), since nobody can grant the role through the UI initially.
- [ ] Locations CRUD: create (pick the point on a map), edit, delete, set name/description/address/type and release date. List unreleased locations too. This replaces seeding with `seeds/blacksburg.sql`.
- [ ] Decide each location's submission radius (one global value, or a `radius_meters` column per location).
- [ ] Submission review: list submissions by location or status, view the upload, accept or reject with a note.
- [ ] Users: list, search, change role, ban/delete.

### Submissions (users upload from a location)

- [ ] Decide what a submission contains (photo, text, or both). Photos need storage: add an R2 bucket binding and store the object key on the submission.
- [ ] `submissions` table: `location_id` (FK to `locations`, cascade delete), submitter user ID, content/upload key, submitted latitude/longitude and accuracy, status (`pending` / `accepted` / `rejected`), reviewer ID, review note, reviewed-at, created/updated timestamps. Generate and apply the migration.
- [ ] Submit server function: `requireSession()`, reject unreleased locations, and compute the distance from the submitted coordinates to the location on the server. Reject anything outside the radius. Browser geolocation can be spoofed, so treat this as a deterrent and rely on admin review as the real check.
- [ ] Decide whether a user can submit to the same location more than once (unique index on user + location if not), and rate limit uploads.
- [ ] Map: "Submit from here" action in a released location's popup, enabled only when the user's current position is within the radius. Show the distance otherwise.
- [ ] Let users see their own submissions and statuses on `/account`.

### Visits

- [ ] Decide what `location_visits` means now: probably set it when a submission is accepted (do both writes in one `db.batch()`, since D1 has no interactive transactions), or drop the table and derive visits from accepted submissions.
- [ ] Show visited/unvisited state on map markers and progress on `/account`.
- [ ] Show `address` and `type` in popups; `getLocations` currently selects only name, description, and coordinates.

### Cleanup and quality

- [ ] Drop the starter `todos` table.
- [ ] Render TanStack devtools only in development (`__root.tsx` renders them unconditionally).
- [ ] Email verification and password reset (needs an email provider).
- [ ] Tests: admin authorization (non-admins get 401/403 from every admin server function), submissions rejected for unreleased locations or from outside the radius.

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
