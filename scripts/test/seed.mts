// Seeds a throwaway PGlite database with production-like data for two clubs, so the booking flow and
// club isolation can be tested without touching Neon, Vercel or Google.
//
//   PGLITE_DIR=.data/test-pglite npx tsx scripts/test/seed.mts
//
// PGlite allows one process at a time: run this with the dev server stopped. The same function is
// used in-process by scripts/test/lib.test.mts.
import { randomUUID } from "node:crypto";
import { DateTime } from "luxon";
import { eq } from "drizzle-orm";
import { getDb, schema, type DB } from "../../src/db/index";
import { DEV_FAKE_TOKEN } from "../../src/lib/google";

export const SEED = {
  superAdmin: "ethan@example.edu",
  ali: {
    slug: "ali",
    admin: "ethan@example.edu",
    host2: "host2@example.edu", // juniors & seniors only; also on the Finance Society board
    host3: "host3@example.edu", // never signed in (no Google token) => not bookable
    inactive: "old@example.edu",
    student: "s1@school.edu",
  },
  fs: {
    slug: "finance-society",
    name: "Finance Society",
    timezone: "America/Chicago",
    admin: "fs-admin@example.edu",
    host: "fs-host@example.edu",
    shared: "host2@example.edu",
  },
};

const min = (n: number) => n * 60_000;

async function member(db: DB, orgId: string, email: string, extra: Partial<typeof schema.members.$inferInsert> = {}) {
  const id = randomUUID();
  await db.insert(schema.members).values({
    id,
    orgId,
    email,
    name: extra.name ?? email.split("@")[0],
    googleRefreshToken: DEV_FAKE_TOKEN,
    googleConnectedAt: new Date(),
    location: "Campus café",
    ...extra,
  });
  return id;
}

async function rules(db: DB, memberId: string, startHour: number, endHour: number, slot: number) {
  const rows = [];
  for (let wd = 0; wd < 7; wd++) for (let m = startHour * 60; m < endHour * 60; m += slot) rows.push({ id: randomUUID(), memberId, weekday: wd, startMin: m, mode: null });
  await db.insert(schema.availabilityRules).values(rows);
}

type BookingOpts = { status?: "confirmed" | "cancelled"; source?: "web" | "manual"; feedback?: { attended: boolean; rating?: number | null; program?: string } };
async function booking(db: DB, orgId: string, memberId: string, email: string, startsAt: Date, slot: number, opts: BookingOpts = {}) {
  const id = randomUUID();
  await db.insert(schema.bookings).values({
    id,
    orgId,
    memberId,
    studentName: `Student ${email.split("@")[0]}`,
    studentEmail: email,
    studentYear: "freshman",
    startsAt,
    endsAt: new Date(startsAt.getTime() + min(slot)),
    mode: "in_person",
    location: "Campus café",
    status: opts.status ?? "confirmed",
    source: opts.source ?? "web",
    createdAt: new Date(startsAt.getTime() - min(60 * 24)),
    cancelledAt: opts.status === "cancelled" ? new Date() : null,
  });
  if (opts.feedback) {
    await db.insert(schema.feedback).values({
      id: randomUUID(),
      orgId,
      bookingId: id,
      memberId,
      attended: opts.feedback.attended,
      rating: opts.feedback.attended ? (opts.feedback.rating ?? 4) : null,
      program: opts.feedback.program ?? "",
      notes: opts.feedback.attended ? "Great conversation." : "",
    });
  }
  return id;
}

export type Seeded = Awaited<ReturnType<typeof seed>>;

export async function seed() {
  const db = await getDb();
  const ali = (await db.query.organizations.findFirst({ where: eq(schema.organizations.slug, "ali") }))!;
  if (!ali) throw new Error("migration did not create ALI");
  const nowNY = DateTime.now().setZone(ali.timezone);
  // Production ALI's window (Sept 7–19, 2026) is over. The admin would move it in the settings UI; do the same here.
  const windowStart = nowNY.minus({ days: 7 }).toISODate()!;
  const windowEnd = nowNY.plus({ days: 14 }).toISODate()!;
  await db.update(schema.organizations).set({ windowStart, windowEnd }).where(eq(schema.organizations.id, ali.id));

  // ---- ALI ----------------------------------------------------------------------------------
  const aliAdmin = (await db.query.members.findFirst({ where: eq(schema.members.email, SEED.ali.admin) }))?.id
    ?? (await member(db, ali.id, SEED.ali.admin, { name: "Ethan", title: "President", isAdmin: true }));
  await db.update(schema.members).set({ googleRefreshToken: DEV_FAKE_TOKEN, googleConnectedAt: new Date(), name: "Ethan", title: "President", location: "Campus café" }).where(eq(schema.members.id, aliAdmin));
  const aliHost2 = await member(db, ali.id, SEED.ali.host2, { name: "Host Two", title: "VP Events", acceptedYears: "junior,senior" });
  const aliHost3 = await member(db, ali.id, SEED.ali.host3, { name: "Host Three", googleRefreshToken: null, googleConnectedAt: null });
  await member(db, ali.id, SEED.ali.inactive, { name: "Former Member", active: false });
  await rules(db, aliAdmin, 10, 12, ali.slotMinutes); // Mon–Sun 10:00–12:00 ET
  await rules(db, aliHost2, 10, 12, ali.slotMinutes);
  await rules(db, aliHost3, 10, 12, ali.slotMinutes); // must never be offered (not connected)

  const past = (d: number, h: number) => nowNY.minus({ days: d }).set({ hour: h, minute: 0, second: 0, millisecond: 0 }).toJSDate();
  const future = (d: number, h: number) => nowNY.plus({ days: d }).set({ hour: h, minute: 0, second: 0, millisecond: 0 }).toJSDate();
  const aliBookings = {
    webAttended: await booking(db, ali.id, aliAdmin, "s1@school.edu", past(3, 10), 30, { feedback: { attended: true, rating: 5, program: "Analyst" } }),
    webNoShow: await booking(db, ali.id, aliHost2, "s2@school.edu", past(3, 11), 30, { feedback: { attended: false } }),
    webNoFeedback: await booking(db, ali.id, aliAdmin, "s3@school.edu", past(2, 10), 30),
    manual: await booking(db, ali.id, aliAdmin, "s4@school.edu", past(5, 15), 30, { source: "manual", feedback: { attended: true, rating: 3 } }),
    manualNoEmail: await booking(db, ali.id, aliHost2, "", past(6, 16), 30, { source: "manual", feedback: { attended: true, rating: 4 } }),
    cancelled: await booking(db, ali.id, aliHost2, "s1@school.edu", past(4, 10), 30, { status: "cancelled" }),
    upcoming: await booking(db, ali.id, aliAdmin, "s5@school.edu", future(2, 10), 30),
  };

  // ---- Finance Society (second club, different timezone, extra class year) ---------------------
  const fsId = randomUUID();
  const nowCH = DateTime.now().setZone(SEED.fs.timezone);
  await db.insert(schema.organizations).values({
    id: fsId,
    slug: SEED.fs.slug,
    name: SEED.fs.name,
    tagline: "Coffee with the Finance Society board",
    timezone: SEED.fs.timezone,
    slotMinutes: 30,
    dayStartHour: 9,
    dayEndHour: 21,
    windowStart: nowCH.minus({ days: 7 }).toISODate()!,
    windowEnd: nowCH.plus({ days: 14 }).toISODate()!,
    classYears: [
      { id: "freshman", label: "Freshman" },
      { id: "sophomore", label: "Sophomore" },
      { id: "junior", label: "Junior" },
      { id: "senior", label: "Senior" },
      { id: "grad", label: "Grad student" },
    ],
  });
  const fs = (await db.query.organizations.findFirst({ where: eq(schema.organizations.id, fsId) }))!;
  const years = "freshman,sophomore,junior,senior,grad";
  const fsAdmin = await member(db, fs.id, SEED.fs.admin, { name: "Fin Admin", title: "President", isAdmin: true, acceptedYears: years });
  const fsHost = await member(db, fs.id, SEED.fs.host, { name: "Fin Host", acceptedYears: years });
  const fsShared = await member(db, fs.id, SEED.fs.shared, { name: "Host Two", title: "Treasurer", acceptedYears: years }); // same email as ALI's host2
  await rules(db, fsAdmin, 14, 16, 30); // Mon–Sun 14:00–16:00 CT
  await rules(db, fsHost, 14, 16, 30);
  await rules(db, fsShared, 14, 16, 30);
  const pastC = (d: number, h: number) => nowCH.minus({ days: d }).set({ hour: h, minute: 0, second: 0, millisecond: 0 }).toJSDate();
  const fsBookings = {
    web1: await booking(db, fs.id, fsAdmin, "f1@school.edu", pastC(2, 14), 30, { feedback: { attended: true, rating: 4 } }),
    web2: await booking(db, fs.id, fsHost, "f2@school.edu", pastC(2, 15), 30, { feedback: { attended: false } }),
    manual: await booking(db, fs.id, fsShared, "f3@school.edu", pastC(3, 12), 30, { source: "manual", feedback: { attended: true, rating: 5 } }),
    cancelled: await booking(db, fs.id, fsHost, "f1@school.edu", pastC(1, 14), 30, { status: "cancelled" }),
  };

  return {
    db,
    ali: (await db.query.organizations.findFirst({ where: eq(schema.organizations.id, ali.id) }))!,
    fs,
    aliMembers: { admin: aliAdmin, host2: aliHost2, host3: aliHost3 },
    fsMembers: { admin: fsAdmin, host: fsHost, shared: fsShared },
    aliBookings,
    fsBookings,
  };
}

if (process.argv[1]?.endsWith("seed.mts")) {
  process.env.ADMIN_EMAIL ??= SEED.superAdmin;
  const s = await seed();
  const dir = process.env.PGLITE_DIR ?? ".data/pglite";
  // Ids the HTTP test needs (it cannot open the database while the dev server has it).
  const { writeFileSync } = await import("node:fs");
  writeFileSync(`${dir}.seed.json`, JSON.stringify({ aliBooking: s.aliBookings.webAttended, fsBooking: s.fsBookings.web1 }, null, 2));
  console.log(`Seeded ${s.ali.name} (${s.ali.slug}) and ${s.fs.name} (/c/${s.fs.slug}) in ${dir}`);
  process.exit(0);
}
