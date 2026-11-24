// Booking flow and club isolation against an in-process Postgres (PGlite), using the real app code
// (migrations, availability engine, booking core, stats) without Next, Google or email.
//   npx tsx scripts/test/lib.test.mts
import { rmSync } from "node:fs";
import path from "node:path";
import { DateTime } from "luxon";
import { and, eq } from "drizzle-orm";

const dir = path.resolve(import.meta.dirname, "../../.data/lib-test-pglite");
rmSync(dir, { recursive: true, force: true });
process.env.PGLITE_DIR = dir;
process.env.ADMIN_EMAIL = "ethan@example.edu";
delete process.env.DATABASE_URL;

const { schema } = await import("../../src/db/index");
const { seed, SEED } = await import("./seed.mjs"); // TypeScript and tsx both map .mjs to seed.mts
const { computeOpenSlots, candidatesForSlot } = await import("../../src/lib/availability");
const { bookSlot } = await import("../../src/lib/booking");
const { bookingWindow, now } = await import("../../src/lib/time");
const { clubStats } = await import("../../src/lib/stats");
const { parseClassYears } = await import("../../src/lib/classYears");
const { clubPath, getClubBySlug } = await import("../../src/lib/club");

let failures = 0;
const check = (cond: unknown, msg: string) => {
  if (cond) console.log("  ok   ", msg);
  else {
    failures++;
    console.error("  FAIL ", msg);
  }
};
const section = (s: string) => console.log(`\n${s}`);

const s = await seed();
const { db, ali, fs } = s;
const aliIds = new Set<string>(Object.values(s.aliMembers));
const fsIds = new Set<string>(Object.values(s.fsMembers));

section("club lookup & paths");
check((await getClubBySlug("ali"))?.id === ali.id, "ALI found by slug");
check((await getClubBySlug("finance-society"))?.id === fs.id, "second club found by slug");
check((await getClubBySlug("nope")) === null, "unknown slug -> null");
check(clubPath(ali) === "/" && clubPath(ali, "/member") === "/member" && clubPath(ali, "/admin") === "/admin", "ALI keeps root URLs");
check(clubPath(fs) === "/c/finance-society" && clubPath(fs, "/member") === "/c/finance-society/member", "other clubs live under /c/<slug>");
check(ali.slotMinutes === 30 && ali.timezone === "America/New_York" && ali.classYears.length === 4, "ALI settings carried over from config");
const sharedRows = await db.query.members.findMany({ where: eq(schema.members.email, SEED.ali.host2) });
check(sharedRows.length === 2 && new Set(sharedRows.map((m) => m.orgId)).size === 2, "same email sits on both boards (unique per club)");

section("ALI open slots");
const aliWin = bookingWindow(ali);
const aliSlotsFresh = await computeOpenSlots(ali, now(ali.timezone), aliWin.end, "freshman");
check(aliSlotsFresh.length > 0, `ALI offers ${aliSlotsFresh.length} slots to freshmen`);
const aliCands = aliSlotsFresh.flatMap((x) => x.candidates.map((c) => c.memberId));
check(aliCands.every((id) => aliIds.has(id)), "every ALI candidate is an ALI member");
check(!aliCands.some((id) => fsIds.has(id)), "no Finance Society host is ever offered on ALI");
check(!aliCands.includes(s.aliMembers.host3), "host who never connected Google is not offered");
check(!aliCands.includes(s.aliMembers.host2), "host2 (juniors/seniors only) not offered to freshmen");
const aliSlotsJunior = await computeOpenSlots(ali, now(ali.timezone), aliWin.end, "junior");
check(aliSlotsJunior.some((x) => x.candidates.some((c) => c.memberId === s.aliMembers.host2)), "host2 offered to juniors");
const nyHours = new Set(aliSlotsFresh.map((x) => DateTime.fromJSDate(x.startsAt).setZone(ali.timezone).hour));
check([...nyHours].every((h) => h === 10 || h === 11), `ALI slots fall at 10–11 ET (${[...nyHours].join(",")})`);
check(aliSlotsFresh.every((x) => x.startsAt >= aliWin.start.toJSDate() && x.startsAt < aliWin.end.toJSDate()), "all ALI slots inside ALI's window");
const upcomingAli = (await db.query.bookings.findMany({ where: eq(schema.bookings.id, s.aliBookings.upcoming) }))[0];
check(!aliSlotsFresh.some((x) => x.startsAt.getTime() === upcomingAli.startsAt.getTime() && x.candidates.some((c) => c.memberId === upcomingAli.memberId)), "already-booked slot not offered for that host");

section("Finance Society open slots");
const fsWin = bookingWindow(fs);
const fsSlots = await computeOpenSlots(fs, now(fs.timezone), fsWin.end, "grad");
check(fsSlots.length > 0, `Finance Society offers ${fsSlots.length} slots to grad students (its extra class year)`);
const fsCands = fsSlots.flatMap((x) => x.candidates.map((c) => c.memberId));
check(fsCands.every((id) => fsIds.has(id)) && !fsCands.some((id) => aliIds.has(id)), "only Finance Society hosts offered on Finance Society");
const chHours = new Set(fsSlots.map((x) => DateTime.fromJSDate(x.startsAt).setZone(fs.timezone).hour));
check([...chHours].every((h) => h === 14 || h === 15), `Finance Society slots fall at 14–15 Chicago time (${[...chHours].join(",")})`);
check((await computeOpenSlots(ali, now(ali.timezone), aliWin.end, "grad")).length === 0, "ALI has no 'grad' year, so no slots for it");

section("ALI booking flow");
const slot = aliSlotsFresh[0];
const r1 = await bookSlot(ali, { startsAt: slot.startsAt.toISOString(), name: "Taylor Test", email: "taylor@school.edu", notes: "Recruiting", preferredMode: "any", year: "freshman" });
check(r1.ok, `booking succeeds: ${r1.ok ? r1.booking.id : r1.error}`);
if (r1.ok) {
  check(r1.booking.orgId === ali.id, "booking belongs to ALI");
  check(aliIds.has(r1.booking.memberId) && r1.booking.memberId !== s.aliMembers.host2, "matched to an eligible ALI host");
  check(r1.calendarFailed && !!r1.booking.calendarError === false, "dev token: calendar invite fails gracefully, booking kept");
  const stored = await db.query.bookings.findFirst({ where: eq(schema.bookings.id, r1.booking.id) });
  check(stored?.status === "confirmed" && stored.calendarError != null, "stored as confirmed with calendar error recorded");
  const again = await candidatesForSlot(ali, slot.startsAt, "freshman");
  check(!again.some((c) => c.memberId === r1.booking.memberId), "that host no longer offered at that time");
}
const r2 = await bookSlot(ali, { startsAt: aliSlotsFresh[1].startsAt.toISOString(), name: "Taylor Test", email: "taylor@school.edu", preferredMode: "any", year: "freshman" });
check(!r2.ok && /already have an upcoming/.test(r2.ok ? "" : r2.error), "second ALI booking for same student rejected (1 per club)");
const r3 = await bookSlot(ali, { startsAt: aliSlotsFresh[1].startsAt.toISOString(), name: "X", email: "x@school.edu", preferredMode: "any", year: "grad" });
check(!r3.ok, "unknown class year rejected for ALI");
const outside = aliWin.end.plus({ days: 1, hours: 10 }).toJSDate().toISOString();
const r4 = await bookSlot(ali, { startsAt: outside, name: "X", email: "x@school.edu", preferredMode: "any", year: "freshman" });
check(!r4.ok && /only run/.test(r4.ok ? "" : r4.error), "booking outside the window rejected");

section("Finance Society booking flow + isolation");
const fsSlot = fsSlots[0];
const f1 = await bookSlot(fs, { startsAt: fsSlot.startsAt.toISOString(), name: "Taylor Test", email: "taylor@school.edu", preferredMode: "any", year: "grad" });
check(f1.ok, `same student can book in the second club: ${f1.ok ? f1.booking.id : f1.error}`);
if (f1.ok) {
  check(f1.booking.orgId === fs.id && fsIds.has(f1.booking.memberId), "booking belongs to Finance Society and a Finance Society host");
  const crossA = await db.query.bookings.findFirst({ where: and(eq(schema.bookings.id, f1.booking.id), eq(schema.bookings.orgId, ali.id)) });
  check(!crossA, "Finance Society booking is not visible through ALI (confirmation page would 404)");
}
if (r1.ok) {
  const crossB = await db.query.bookings.findFirst({ where: and(eq(schema.bookings.id, r1.booking.id), eq(schema.bookings.orgId, fs.id)) });
  check(!crossB, "ALI booking is not visible through Finance Society");
}
const aliRows = await db.query.bookings.findMany({ where: eq(schema.bookings.orgId, ali.id) });
const fsRows = await db.query.bookings.findMany({ where: eq(schema.bookings.orgId, fs.id) });
check(aliRows.every((b) => aliIds.has(b.memberId)) && fsRows.every((b) => fsIds.has(b.memberId)), "every booking's host belongs to the booking's club");
const aliFb = await db.query.feedback.findMany({ where: eq(schema.feedback.orgId, ali.id) });
const fsFb = await db.query.feedback.findMany({ where: eq(schema.feedback.orgId, fs.id) });
const aliBookingIds = new Set(aliRows.map((b) => b.id));
check(aliFb.every((f) => aliBookingIds.has(f.bookingId)) && fsFb.every((f) => !aliBookingIds.has(f.bookingId)), "feedback stays with its club");
const aliMembers = await db.query.members.findMany({ where: eq(schema.members.orgId, ali.id) });
check(!aliMembers.some((m) => m.email === SEED.fs.admin || m.email === SEED.fs.host), "Finance Society-only emails are not ALI members");
// Shared person: an ALI slot booked with host2 (junior) does not block their Finance Society row and vice versa.
const h2Ali = sharedRows.find((m) => m.orgId === ali.id)!;
const h2Fs = sharedRows.find((m) => m.orgId === fs.id)!;
check(h2Ali.id !== h2Fs.id && h2Ali.acceptedYears !== h2Fs.acceptedYears, "shared person has independent profiles per club");

section("stats");
const aliStats = clubStats(await db.query.bookings.findMany({ where: eq(schema.bookings.orgId, ali.id) }), aliFb);
// Seed: 3 past web + 1 upcoming web + 1 new web booking = 5 web; 2 manual; 1 cancelled; 1 no-show.
check(aliStats.confirmedWeb === 5, `ALI confirmed web = 5 (got ${aliStats.confirmedWeb})`);
check(aliStats.confirmedManual === 2, `ALI confirmed manual = 2 (got ${aliStats.confirmedManual})`);
check(aliStats.cancelled === 1, `ALI cancelled = 1 (got ${aliStats.cancelled})`);
check(aliStats.noShows === 1, `ALI no-shows = 1 (got ${aliStats.noShows})`);
// s1, s2, s3, s4, s5, taylor (blank manual email ignored; cancelled s1 duplicate ignored) = 6
check(aliStats.uniqueStudents === 6, `ALI unique students = 6 (got ${aliStats.uniqueStudents})`);
check(aliStats.upcoming === 2, `ALI upcoming = 2 (got ${aliStats.upcoming})`);
check(aliStats.completed === 4 && aliStats.feedbackPending === 1, `ALI completed = 4, pending feedback = 1 (got ${aliStats.completed}, ${aliStats.feedbackPending})`);
const fsStats = clubStats(fsRows, fsFb);
check(fsStats.confirmedWeb === 3 && fsStats.confirmedManual === 1 && fsStats.cancelled === 1 && fsStats.noShows === 1 && fsStats.uniqueStudents === 4, `Finance Society stats web 3 / manual 1 / cancelled 1 / no-show 1 / students 4 (got ${fsStats.confirmedWeb}/${fsStats.confirmedManual}/${fsStats.cancelled}/${fsStats.noShows}/${fsStats.uniqueStudents})`);

section("class year editing");
const edited = parseClassYears("Freshman\nSophomore\nJunior\nSenior\nGrad Student\n", ali.classYears);
check(Array.isArray(edited) && edited.length === 5 && edited[0].id === "freshman" && edited[4].id === "grad-student", "existing ids kept, new label gets a slug id");
check(typeof parseClassYears("\n\n", ali.classYears) === "string", "empty list rejected");
check(Array.isArray(parseClassYears("first-year\nFirst Year\nFIRST-YEAR", [])) && (parseClassYears("first-year\nFirst Year\nFIRST-YEAR", []) as unknown[]).length === 1, "duplicate ids collapse");

if (failures) {
  console.error(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log("\nlib test passed");
process.exit(0);
