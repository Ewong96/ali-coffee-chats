import { randomUUID } from "node:crypto";
import { and, count, eq, gt, inArray } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { Booking, Member } from "@/db/schema";
import { candidatesForSlot, locationFor } from "./availability";
import { syncBookingToCalendar } from "./calendarSync";
import type { Club } from "./club";
import { isClassYear, type MeetingMode } from "./config";
import { bookingWindow, fmtWindow } from "./time";

export type BookingInput = {
  startsAt: string; // ISO instant
  name: string;
  email: string;
  notes?: string;
  preferredMode: "any" | MeetingMode;
  year: string;
};

export type BookingOutcome =
  | { ok: true; booking: Booking; member: Member; mode: MeetingMode; location: string; calendarFailed: boolean }
  | { ok: false; error: string };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const TAKEN = "Sorry, that time was just taken. Please pick another slot.";

/**
 * Book a slot with the least-loaded eligible host of this club. Everything is scoped to the club:
 * the window, the class years, the host pool, and the one-active-booking-per-student rule.
 * Pure data + calendar work; the caller (a server action) sends emails and revalidates pages.
 */
export async function bookSlot(club: Club, input: BookingInput): Promise<BookingOutcome> {
  const name = (input.name ?? "").trim().slice(0, 100);
  const email = (input.email ?? "").trim().toLowerCase();
  const notes = (input.notes ?? "").trim().slice(0, 1000);
  const startsAt = new Date(input.startsAt);
  if (!club.active) return { ok: false, error: `${club.name} isn't taking coffee chat bookings right now.` };
  if (!name) return { ok: false, error: "Please enter your name." };
  if (!EMAIL_RE.test(email)) return { ok: false, error: "Please enter a valid email." };
  if (Number.isNaN(startsAt.getTime())) return { ok: false, error: "Invalid time." };
  if (!isClassYear(club.classYears, input.year)) return { ok: false, error: "Please pick your class year first." };
  const year = input.year;
  const win = bookingWindow(club);
  if (startsAt < win.start.toJSDate() || startsAt >= win.end.toJSDate()) {
    return { ok: false, error: `Coffee chats only run ${fmtWindow(club)}.` };
  }

  const db = await getDb();

  // At most N active bookings per student, per club.
  const [{ n: active }] = await db
    .select({ n: count() })
    .from(schema.bookings)
    .where(
      and(
        eq(schema.bookings.orgId, club.id),
        eq(schema.bookings.studentEmail, email),
        eq(schema.bookings.status, "confirmed"),
        gt(schema.bookings.startsAt, new Date()),
      ),
    );
  if (Number(active) >= club.maxActiveBookingsPerStudent) {
    return { ok: false, error: "You already have an upcoming coffee chat. Check your calendar invite for details." };
  }

  let candidates = await candidatesForSlot(club, startsAt, year);
  if (input.preferredMode !== "any") candidates = candidates.filter((c) => c.mode === input.preferredMode);
  if (!candidates.length) return { ok: false, error: TAKEN };

  // Least-booked member first, random tie-break.
  const ids = candidates.map((c) => c.memberId);
  const loads = await db
    .select({ memberId: schema.bookings.memberId, n: count() })
    .from(schema.bookings)
    .where(and(inArray(schema.bookings.memberId, ids), eq(schema.bookings.status, "confirmed"), gt(schema.bookings.startsAt, new Date())))
    .groupBy(schema.bookings.memberId);
  const loadOf = new Map(loads.map((l) => [l.memberId, Number(l.n)]));
  const ordered = [...candidates]
    .map((c) => ({ c, load: loadOf.get(c.memberId) ?? 0, r: Math.random() }))
    .sort((a, b) => a.load - b.load || a.r - b.r)
    .map((x) => x.c);

  const members = await db.query.members.findMany({ where: and(eq(schema.members.orgId, club.id), inArray(schema.members.id, ids)) });
  const endsAt = new Date(startsAt.getTime() + club.slotMinutes * 60_000);

  for (const cand of ordered) {
    const member = members.find((m) => m.id === cand.memberId);
    if (!member?.googleRefreshToken) continue;
    const id = randomUUID();
    const location = locationFor(member, cand.mode);
    try {
      await db.insert(schema.bookings).values({
        id,
        orgId: club.id,
        memberId: member.id,
        studentName: name,
        studentEmail: email,
        studentNotes: notes,
        studentYear: year,
        startsAt,
        endsAt,
        mode: cand.mode,
        location,
      });
    } catch {
      continue; // slot raced by another booking for this member; try next candidate
    }

    // Create the calendar event on the member's Google Calendar; Google emails the student an invite.
    const inserted = await db.query.bookings.findFirst({ where: eq(schema.bookings.id, id) });
    if (!inserted) return { ok: false, error: TAKEN };
    const sync = await syncBookingToCalendar(club, inserted, member);
    return {
      ok: true,
      booking: inserted,
      member,
      mode: cand.mode,
      location: sync.ok ? sync.location : location,
      calendarFailed: !sync.ok,
    };
  }
  return { ok: false, error: TAKEN };
}
