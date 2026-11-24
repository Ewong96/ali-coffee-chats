# Coffee Chats

A small scheduling app for student club eboards. Board members paint their weekly availability, students pick any open time, and the app assigns the least-booked available member and puts a Google Calendar event on that member's calendar with the student as a guest. Google emails both invites.

Several clubs share one deployment. Each club has its own admins, hosts, availability, settings, bookings and feedback; nothing is shared between clubs. ALI is the "default" club and lives at the root URLs; every other club lives at a private link, `/c/<slug>`.

## How it works

| Who | Where (ALI) | Where (other clubs) | What they do |
| --- | --- | --- | --- |
| Students | `/` | `/c/<slug>` | Pick their class year, then see merged availability for the club's booking window from members who chat with that year. Pick a slot, enter name + email. No login. |
| Eboard | `/member` | `/c/<slug>/member` | Sign in with Google (allow-listed emails only). Set name, role, default meeting spot or Zoom link, and which class years they will chat with. Paint a weekly grid; add per-date overrides; see and cancel upcoming chats; leave feedback on past chats (attended, program, 1–5 fit rating, notes); log chats that happened outside the site. |
| Club admin | `/admin` | `/c/<slug>/admin` | Edit the club's settings (name, booking window, chat length, timezone, grid hours, class years, booking-page text), add or remove eboard emails, see stats and all upcoming chats, view or download (CSV) all chat feedback. |
| Site super-admin | `/super` | | Create a club (name, link name, first admin email), close or reopen a club, see bookings per club. |

Matching: at booking time the app finds every member of that club free at that slot who accepts the student's class year (weekly rule, minus per-date blocks, minus existing bookings, minus busy time on their Google Calendar) and picks the one with the fewest upcoming chats. Ties are random.

Club settings live in the `organizations` table and are edited at `/admin` (or `/c/<slug>/admin`). `src/lib/config.ts` only holds app-wide constants.

## Local development

```bash
npm install
cp .env.example .env.local   # fill in AUTH_SECRET (openssl rand -base64 32) and ADMIN_EMAIL
npm run dev
```

Without `DATABASE_URL` the app uses an embedded Postgres (PGlite) stored in `.data/`. Migrations run automatically on first request and create the ALI club.

To try the eboard side before Google OAuth is configured, set `DEV_LOGIN=true` in `.env.local`. The login page then shows a local-only form that signs you in as any allow-listed email. This is ignored in production. Bookings made this way record a calendar error instead of creating a real event.

`ADMIN_EMAIL` is always made an admin of ALI and is a site super-admin. Add more super-admins with `SUPER_ADMIN_EMAILS` (comma-separated).

## Tests

No external database is needed; everything runs against an in-process Postgres.

```bash
npm test                 # all three below
npm run test:migration   # applies the multi-club migration to a legacy-shaped database with data and checks the backfill
npm run test:lib         # booking engine + club isolation + stats, using the real app code
npm run test:e2e         # starts next dev on :3123 with a seeded database and checks pages, sign-in and admin access over HTTP
```

`npm run seed:test` fills `.data/test-pglite` with two clubs of sample data; run the app against it with `PGLITE_DIR=.data/test-pglite DEV_LOGIN=true npm run dev` (dev login as `ethan@example.edu`, `fs-admin@example.edu` or `host2@example.edu`).

## Email notifications (Gmail)

When a student books, the host gets an email with the details (Google Calendar does not notify the owner of events created on their own calendar). If the calendar invite fails, the student is emailed a confirmation too. Emails are sent from one Gmail account through SMTP, with the club's name as the sender name:

1. On the Gmail account you want to send from, turn on 2-Step Verification (Google Account → Security).
2. Go to https://myaccount.google.com/apppasswords, create an app password named "Coffee Chats", and copy the 16-character code.
3. Set `GMAIL_USER` to that Gmail address and `GMAIL_APP_PASSWORD` to the code (spaces are fine, they are ignored).

If these are not set, booking still works and the skipped email is logged.

## Google Cloud setup (required for real sign-in and calendar invites)

One OAuth client serves every club.

1. Go to https://console.cloud.google.com and create a project (e.g. "ALI Coffee Chats").
2. **APIs & Services → Library**: enable **Google Calendar API**.
3. **APIs & Services → OAuth consent screen**: External, fill in app name and support email. Add scopes:
   - `.../auth/userinfo.email`, `.../auth/userinfo.profile`, `openid`
   - `https://www.googleapis.com/auth/calendar.events`
   - `https://www.googleapis.com/auth/calendar.freebusy`
   
   **Important:** while the app is in **Testing** mode, Google expires every sign-in token after 7 days, after which calendar invites stop working until the member signs in again. Once sign-in works, go to **Audience → Publish app** to move it to production. Google will warn that the app is unverified (each member clicks "Advanced → Go to ALI Coffee Chats" once when signing in), but tokens then last indefinitely. Members must sign in once more after publishing.
4. **APIs & Services → Credentials → Create credentials → OAuth client ID**, type **Web application**. Authorized redirect URIs:
   - `http://localhost:3000/api/auth/callback/google`
   - `https://YOUR-DOMAIN/api/auth/callback/google`
5. Copy the client ID and secret into `AUTH_GOOGLE_ID` and `AUTH_GOOGLE_SECRET`.

Members grant calendar access the first time they sign in. The refresh token is stored so events can be created later without them being online. A person on two boards signs in once; the token is stored on both of their member rows. If a member revokes access, they see a red banner on their dashboard asking them to sign in again.

## Deploying (Vercel + hosted Postgres)

1. Create a free Postgres database on [Neon](https://neon.tech) or [Supabase](https://supabase.com) and copy the connection string.
2. Push this folder to GitHub and import it in [Vercel](https://vercel.com).
3. Set environment variables in Vercel:
   - `AUTH_SECRET`
   - `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET`
   - `ADMIN_EMAIL` (ALI admin and site super-admin)
   - `SUPER_ADMIN_EMAILS` (optional, comma-separated extra super-admins)
   - `DATABASE_URL`
   - `GMAIL_USER`, `GMAIL_APP_PASSWORD` (optional, for booking emails)
   - `AUTH_URL` = your deployed origin, e.g. `https://ali-chats.vercel.app`
4. Add the production redirect URI to the Google OAuth client (step 4 above).
5. Deploy. Migrations in `drizzle/` run automatically on first request.

Do not set `DEV_LOGIN` in production.

To test the feedback form locally you need a chat in the past. With the dev server stopped, run `node scripts/seed-past-booking.mjs [club-slug]` to insert one for that club's admin.

## Adding a club

Sign in as a super-admin, open `/super`, and fill in the club's name, link name and the first admin's Google email. Send the admin `https://YOUR-DOMAIN/c/<slug>/member/login`. After signing in they can set the booking window, chat length, timezone and class years at `/c/<slug>/admin` and add their eboard. Students book at `https://YOUR-DOMAIN/c/<slug>`. Clubs are never listed publicly.

## Changing the schema

Edit `src/db/schema.ts`, then:

```bash
npx drizzle-kit generate
```

This writes a new SQL file into `drizzle/`, which is applied on next startup. Review the SQL before committing: for tables with data, prefer `IF NOT EXISTS`, nullable-then-backfill-then-`NOT NULL`, as in `drizzle/0004_organizations.sql`.

## Project layout

```
src/app/(default)/*              ALI (default club) routes: /, /member, /admin, /book/confirmed/[id], /privacy, /terms, /super
src/app/c/[slug]/*               the same pages for every other club
src/app/actions/*.ts             server actions (book, member, admin, super); each takes the club slug
src/views/*.tsx                  the page bodies shared by both route trees
src/lib/club.ts                  club lookup, URL helpers, settings
src/lib/booking.ts               booking core (matching + calendar), testable without Next
src/lib/availability.ts          open-slot computation per club
src/lib/google.ts                Google Calendar API (token refresh, free/busy, events)
src/lib/config.ts                app-wide constants and types
src/db/schema.ts                 database tables (organizations, members, bookings, …)
src/auth.ts                      Auth.js config (Google, allow-list across clubs, dev login, super-admins)
scripts/test/*                   migration, library and HTTP tests against PGlite
```
