// Dev helper: inserts a past booking for the admin member so the feedback flow can be tested locally.
// Run with the dev server STOPPED (PGlite allows one process): node scripts/seed-past-booking.mjs [club-slug]
import { PGlite } from "@electric-sql/pglite";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

const slug = process.argv[2] ?? "ali";
const db = new PGlite(process.env.PGLITE_DIR ?? fileURLToPath(new URL("../.data/pglite", import.meta.url)));
const club = (await db.query("select id, slot_minutes from organizations where slug = $1", [slug])).rows[0];
if (!club) throw new Error(`No club with slug "${slug}".`);
const admin = (await db.query("select id from members where org_id = $1 and is_admin = true limit 1", [club.id])).rows[0];
if (!admin) throw new Error("No admin member yet. Sign in once first.");
const start = new Date(Date.now() - 24 * 3600 * 1000);
start.setMinutes(0, 0, 0);
const end = new Date(start.getTime() + club.slot_minutes * 60 * 1000);
await db.query(
  `insert into bookings (id, org_id, member_id, student_name, student_email, student_notes, student_year, starts_at, ends_at, mode, location, status)
   values ($1,$2,$3,$4,$5,$6,$7,$8,$9,'in_person','Starbucks in the Student Union','confirmed')`,
  [randomUUID(), club.id, admin.id, "Marcus Lee", "marcus.lee@school.edu", "Wants to know about the analyst program.", "freshman", start, end],
);
console.log(`Inserted past booking for ${slug} at`, start.toISOString());
await db.close();
