# Multi-club support: what changed and what to do next

Written for Ethan. Everything below is on the `multi-club` branch. Nothing has been pushed, deployed, or run against the real database.

## What changed, in plain terms

**One app, many clubs.** The site used to know about exactly one club (ALI, hard-coded in the source). It now keeps a list of clubs in the database. Each club has its own eboard, its own availability, its own bookings and feedback, and its own settings. A club never sees another club's data.

**ALI is untouched for students and the eboard.** ALI is the "default" club. Its pages stay exactly where they were: the booking page at `/`, the eboard dashboard at `/member`, the admin page at `/admin`, old confirmation links at `/book/confirmed/...`. Every existing member, booking and piece of feedback becomes ALI's when the database update runs. ALI's current settings (booking window Sept 7–19 2026, 30-minute chats, Eastern time, 8 AM–10 PM grid, the four class years) are copied into ALI's database row.

**Other clubs get a private link.** A club called, say, Finance Society lives at `/c/finance-society`. Its eboard signs in at `/c/finance-society/member/login`, its admin page is `/c/finance-society/admin`. There is no page that lists clubs; if someone does not have the link, they cannot find the club. Unknown links show a normal "not found" page.

**Settings are editable by each club's admin.** The admin page now has a "Club settings" box: club name, booking window dates, chat length, timezone, grid hours, minimum notice, bookings per student, class years (one per line), and optional booking-page text. Changing the window to run another round no longer needs a code change.

**You are the site super-admin.** Whoever is in `ADMIN_EMAIL` (and anyone in a new optional `SUPER_ADMIN_EMAILS`) can open `/super`, create a club, name its first admin, close or reopen a club, and see per-club numbers. Super-admins can also open any club's admin page. Nobody can sign up for a club on their own.

**One Google sign-in for everyone.** The same Google login and calendar connection is shared. A person can be on two boards; they appear once per club, and their calendar connection is shared across their rows. Emails, calendar event titles and page titles use the club's own name.

**Stats.** Each club's admin page shows completed chats, upcoming, students reached, no-shows, chats booked on the site vs logged by hosts, cancelled, and chats still needing feedback. The super-admin page shows the number of clubs and these numbers per club.

**Free.** No billing, pricing or payments anywhere.

## Applying the database update to production safely

The update is `drizzle/0004_organizations.sql`. The app runs pending updates itself the first time it starts after a deploy, the same way the earlier updates were applied. It was written to be safe on a database that already has data, and to do nothing if it is run twice:

1. creates the `organizations` table and the ALI row,
2. adds an `org_id` column to members, bookings and feedback (empty at first),
3. fills `org_id` with ALI for every existing row,
4. only then makes the column required and adds the links and uniqueness rules.

The whole file runs inside one transaction. If any step failed, the database would be left exactly as it was.

Recommended order:

1. **Try it on a Neon branch first.** In the Neon console, create a branch of the production database (this copies the data). Point a local run or a Vercel preview at that branch's connection string and load one page. The update runs and the ALI pages should look exactly as they did. Check `/admin` shows the same members, chats and feedback as before, then delete the branch.
2. **Back up anyway.** Neon keeps point-in-time history; note the time before deploying.
3. **Merge and deploy** `multi-club` as usual. The first request after the deploy applies the update.
4. **Check** `/`, `/member` and `/admin` as ALI, then `/super` as yourself.

What the update does not do: it does not delete or rewrite any existing data, it does not change any booking, and the old `members.email` uniqueness is only replaced by "unique within a club".

## What I tested (all without touching Neon, Vercel or Google)

Everything runs against an in-process Postgres (PGlite), using sample data shaped like production: several hosts (one who never connected Google, one inactive, one who chats only with juniors and seniors), confirmed chats booked on the site and logged by hand, a cancelled chat, feedback with a no-show, and a person who sits on two boards.

- `npm run test:migration` builds a database with the old shape and data, applies the update the way the app does, and checks that every row was moved to ALI, that nothing was lost, that the new rules exist, and that running the update again changes nothing.
- `npm run test:lib` runs the real booking code: ALI offers slots only from ALI hosts at ALI's hours, the second club only from its own hosts in its own timezone, a student can book in both clubs but only once per club, a booking made in one club is invisible from the other, feedback stays with its club, and the stats numbers match the sample data.
- `npm run test:e2e` starts the app with the sample database and uses plain web requests to check: both clubs' public pages, unknown club links return "not found", a confirmation link from one club is "not found" under the other, sign-in redirects, the ALI admin and super-admin pages, that a Finance Society admin cannot open ALI's admin page or ALI's CSV and sees none of ALI's students, that the shared person sees a different profile in each club, and that an email on no eboard cannot sign in.
- `npm run typecheck`, `npm run lint` and `npm run build` pass.

Not tested, because they need real credentials: the live Google sign-in, real calendar invites, and real emails. None of that code path changed in substance; it now receives the club's name and timezone instead of constants.

## Things you need to do by hand

1. **Nothing is required for ALI to keep working.** `ADMIN_EMAIL` already makes you ALI's admin and the super-admin.
2. **Optional:** add `SUPER_ADMIN_EMAILS` in Vercel if anyone else should be able to create clubs.
3. **To add a club:** sign in, open `/super`, enter the club name, link name and the admin's Google email, then send that person `https://YOUR-DOMAIN/c/<link-name>/member/login`. Tell them to set the booking window and class years at `/c/<link-name>/admin` before their eboard paints availability. Students book at `https://YOUR-DOMAIN/c/<link-name>`.
4. **Google consent screen:** the privacy and terms pages now mention that other clubs may use the tool. No change to the OAuth client or scopes is needed.
5. **ALI's next round:** change the booking window at `/admin` instead of editing code.

## Good to know

- A club's **link name cannot be changed** after creation (people will have bookmarked it). Pick it carefully; the name shown on pages can be changed any time.
- **Chat length** is best set before hosts paint availability. If it is changed later, slots that no longer line up are dropped the next time that host saves their grid.
- **Renaming a class year** in settings is treated as a new year: hosts will need to tick it again. Adding a year is harmless.
- "Close bookings" on `/super` only stops students from booking; the club's eboard and admin can still sign in and see their history. There is no delete button for clubs; ask me if you want one.
- If a person is added to a second club after they already connected Google in the first, their connection is copied, so they do not have to sign in again.
- Useful local commands: `npm test` runs all three test suites; `npm run seed:test` fills a local sample database with the two clubs so you can click around with `PGLITE_DIR=.data/test-pglite DEV_LOGIN=true npm run dev` (dev login as `ethan@example.edu`, `fs-admin@example.edu` or `host2@example.edu`).

## Files worth knowing about

- `drizzle/0004_organizations.sql`: the database update.
- `src/db/schema.ts`: the new `organizations` table and `org_id` columns.
- `src/lib/club.ts`: looking up a club and building its links.
- `src/views/*`: the page bodies; `src/app/(default)` serves them for ALI, `src/app/c/[slug]` for everyone else.
- `src/app/(default)/super/page.tsx` and `src/app/actions/super.ts`: the super-admin page.
- `scripts/test/*`: the tests described above.
