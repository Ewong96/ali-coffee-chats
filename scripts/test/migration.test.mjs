// Verifies the multi-club migration (drizzle/0004_organizations.sql) against an in-process Postgres (PGlite):
//   1. apply the pre-multi-club migrations (0000-0003) to an empty database,
//   2. insert production-like single-club data (members, bookings, feedback) that has no org_id,
//   3. apply 0004 through drizzle's migrator exactly as the app does on startup,
//   4. assert every row was backfilled to ALI and the constraints exist,
//   5. re-run the migration SQL by hand to prove it is idempotent.
// Run: node scripts/test/migration.test.mjs
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { randomUUID } from "node:crypto";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "../..");
const migrations = path.join(root, "drizzle");
const journal = JSON.parse(readFileSync(path.join(migrations, "meta/_journal.json"), "utf8"));

let failures = 0;
function check(cond, msg) {
  if (cond) console.log("  ok   ", msg);
  else {
    failures++;
    console.error("  FAIL ", msg);
  }
}

// A migrations folder holding only the entries that existed before multi-club.
const legacy = mkdtempSync(path.join(tmpdir(), "legacy-migrations-"));
cpSync(migrations, legacy, { recursive: true });
const legacyEntries = journal.entries.filter((e) => e.idx <= 3);
writeFileSync(path.join(legacy, "meta/_journal.json"), JSON.stringify({ ...journal, entries: legacyEntries }));

const client = new PGlite();
const db = drizzle(client);

console.log("1. legacy schema");
await migrate(db, { migrationsFolder: legacy });
const cols = await client.query(`select column_name from information_schema.columns where table_name = 'members'`);
check(!cols.rows.some((r) => r.column_name === "org_id"), "members has no org_id before the migration");

console.log("2. production-like data");
const ids = { admin: randomUUID(), host: randomUUID(), inactive: randomUUID() };
const q = (sql, params) => client.query(sql, params);
await q(`insert into members (id, email, name, title, is_admin, google_refresh_token, google_connected_at) values ($1,'ethan@example.edu','Ethan','President',true,'tok-1',now())`, [ids.admin]);
await q(`insert into members (id, email, name, title, google_refresh_token, google_connected_at, accepted_years) values ($1,'host@example.edu','Host Two','VP',  'tok-2',now(),'junior,senior')`, [ids.host]);
await q(`insert into members (id, email, name, active) values ($1,'old@example.edu','Former Member',false)`, [ids.inactive]);
await q(`insert into availability_rules (id, member_id, weekday, start_min) values ($1,$2,0,600),($3,$2,2,660)`, [randomUUID(), ids.admin, randomUUID()]);
await q(`insert into availability_exceptions (id, member_id, date, start_min, kind) values ($1,$2,'2026-09-08',600,'block')`, [randomUUID(), ids.admin]);
const past = new Date(Date.now() - 3 * 86400e3);
const future = new Date(Date.now() + 3 * 86400e3);
const b = { web1: randomUUID(), web2: randomUUID(), cancelled: randomUUID(), manual: randomUUID(), upcoming: randomUUID() };
const ins = (id, member, start, status, source, email) =>
  q(
    `insert into bookings (id, member_id, student_name, student_email, student_year, starts_at, ends_at, mode, location, status, source) values ($1,$2,'Student','${email}','freshman',$3,$4,'in_person','Cafe',$5,$6)`,
    [id, member, start, new Date(start.getTime() + 30 * 60e3), status, source],
  );
await ins(b.web1, ids.admin, past, "confirmed", "web", "s1@school.edu");
await ins(b.web2, ids.host, new Date(past.getTime() + 3600e3), "confirmed", "web", "s2@school.edu");
await ins(b.cancelled, ids.host, new Date(past.getTime() + 7200e3), "cancelled", "web", "s3@school.edu");
await ins(b.manual, ids.admin, new Date(past.getTime() - 86400e3), "confirmed", "manual", "s4@school.edu");
await ins(b.upcoming, ids.admin, future, "confirmed", "web", "s1@school.edu");
await q(`insert into feedback (id, booking_id, member_id, attended, program, rating) values ($1,$2,$3,true,'Analyst',4)`, [randomUUID(), b.web1, ids.admin]);
await q(`insert into feedback (id, booking_id, member_id, attended, rating) values ($1,$2,$3,false,null)`, [randomUUID(), b.web2, ids.host]);
await q(`insert into feedback (id, booking_id, member_id, attended, rating) values ($1,$2,$3,true,5)`, [randomUUID(), b.manual, ids.admin]);
const before = {
  members: (await q(`select count(*)::int n from members`)).rows[0].n,
  bookings: (await q(`select count(*)::int n from bookings`)).rows[0].n,
  feedback: (await q(`select count(*)::int n from feedback`)).rows[0].n,
};
check(before.members === 3 && before.bookings === 5 && before.feedback === 3, `seeded ${before.members} members, ${before.bookings} bookings, ${before.feedback} feedback`);

console.log("3. apply 0004 via drizzle migrator (what the app does on boot)");
await migrate(db, { migrationsFolder: migrations });

console.log("4. verify backfill + constraints");
const orgs = (await q(`select * from organizations`)).rows;
check(orgs.length === 1 && orgs[0].slug === "ali" && orgs[0].name === "ALI", "exactly one club, ALI");
const ali = orgs[0];
check(ali.window_start === "2026-09-07" && ali.window_end === "2026-09-19", "ALI keeps the old booking window");
check(ali.slot_minutes === 30 && ali.timezone === "America/New_York" && ali.day_start_hour === 8 && ali.day_end_hour === 22, "ALI keeps slot length, timezone, grid hours");
check(Array.isArray(ali.class_years) && ali.class_years.map((y) => y.id).join(",") === "freshman,sophomore,junior,senior", "ALI keeps the four class years");
for (const t of ["members", "bookings", "feedback"]) {
  const r = (await q(`select count(*)::int total, count(*) filter (where org_id = $1)::int ali, count(*) filter (where org_id is null)::int nulls from ${t}`, [ali.id])).rows[0];
  check(r.total === before[t] && r.ali === before[t] && r.nulls === 0, `${t}: all ${r.total} rows now belong to ALI (no rows lost)`);
  const nn = (await q(`select is_nullable from information_schema.columns where table_name = $1 and column_name = 'org_id'`, [t])).rows[0];
  check(nn.is_nullable === "NO", `${t}.org_id is NOT NULL`);
  const fk = (await q(`select 1 from pg_constraint where conname = $1`, [`${t}_org_id_organizations_id_fk`])).rows;
  check(fk.length === 1, `${t}.org_id foreign key present`);
}
check((await q(`select 1 from pg_constraint where conname = 'members_email_unique'`)).rows.length === 0, "global members.email uniqueness dropped");
check((await q(`select 1 from pg_indexes where indexname = 'members_org_email'`)).rows.length === 1, "per-club (org_id, email) uniqueness added");
// Same email in a second club is allowed; duplicate within a club is not.
const org2 = randomUUID();
await q(`insert into organizations (id, slug, name, window_start, window_end) values ($1,'other','Other','2026-10-01','2026-10-10')`, [org2]);
await q(`insert into members (id, org_id, email) values ($1,$2,'ethan@example.edu')`, [randomUUID(), org2]);
check(true, "same email can join a second club");
let dup = false;
try {
  await q(`insert into members (id, org_id, email) values ($1,$2,'ethan@example.edu')`, [randomUUID(), ali.id]);
} catch {
  dup = true;
}
check(dup, "duplicate email within one club is rejected");
await q(`delete from organizations where id = $1`, [org2]);
check((await q(`select count(*)::int n from members where org_id = $1`, [org2])).rows[0].n === 0, "deleting a club cascades to its members");

console.log("5. idempotency");
await migrate(db, { migrationsFolder: migrations }); // no pending migrations: must not throw
const sql = readFileSync(path.join(migrations, "0004_organizations.sql"), "utf8");
for (const stmt of sql.split("--> statement-breakpoint")) {
  const s = stmt.trim();
  if (s) await client.exec(s);
}
check(true, "re-running 0004 statement by statement does not error");
check((await q(`select count(*)::int n from organizations`)).rows[0].n === 1, "re-running does not duplicate ALI");
check((await q(`select count(*)::int n from bookings`)).rows[0].n === before.bookings, "re-running does not touch bookings");

await client.close();
rmSync(legacy, { recursive: true, force: true });
if (failures) {
  console.error(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log("\nmigration test passed");
