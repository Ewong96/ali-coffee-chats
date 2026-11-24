import { DateTime } from "luxon";
import { and, eq, gte, inArray, lt } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { Member } from "@/db/schema";
import type { Club } from "./club";
import type { MeetingMode } from "./config";
import { GoogleAuthError, freeBusy, markGoogleDisconnected, type BusyInterval } from "./google";
import { bookingWindow, now, slotInstant, toDateKey, weekdayIndex } from "./time";

export type Candidate = { memberId: string; mode: MeetingMode };
export type OpenSlot = {
  startsAt: Date;
  dateKey: string;
  startMin: number;
  candidates: Candidate[];
};

export function effectiveMode(member: Member, override: string | null | undefined): MeetingMode {
  const m = override ?? member.defaultMode;
  return m === "virtual" ? "virtual" : "in_person";
}

/** Human-readable place for a booking, before any Meet link is generated. */
export function locationFor(member: Member, mode: MeetingMode): string {
  if (mode === "in_person") return member.location || "Location to be shared by your host";
  return member.virtualLink || ""; // empty => Google Meet will be created
}

function overlapsBusy(start: Date, end: Date, busy: BusyInterval[]): boolean {
  return busy.some((b) => b.start < end && b.end > start);
}

export function acceptedYears(member: Member): string[] {
  return member.acceptedYears.split(",").map((y) => y.trim()).filter(Boolean);
}

/** Members of this club eligible to take chats: active, connected to Google Calendar, and (if given) accepting this class year. */
export async function bookableMembers(club: Club, year?: string): Promise<Member[]> {
  const db = await getDb();
  const all = await db.query.members.findMany({ where: and(eq(schema.members.orgId, club.id), eq(schema.members.active, true)) });
  return all.filter((m) => !!m.googleRefreshToken && (!year || acceptedYears(m).includes(year)));
}

/**
 * Every open slot across the club's bookable members between rangeStart (inclusive) and rangeEnd (exclusive).
 * Applies recurring rules, per-date exceptions, existing bookings, lead time, and Google busy blocks.
 */
export async function computeOpenSlots(club: Club, rangeStart: DateTime, rangeEnd: DateTime, year?: string): Promise<OpenSlot[]> {
  const tz = club.timezone;
  // Work in the club timezone regardless of the server's zone (Vercel runs in UTC): day boundaries
  // and weekday lookups below must be club-local days, or evening slots land on the wrong date.
  rangeStart = rangeStart.setZone(tz);
  rangeEnd = rangeEnd.setZone(tz);
  // Clamp to the booking window so nothing outside it is ever offered.
  const win = bookingWindow(club);
  if (rangeStart < win.start) rangeStart = win.start;
  if (rangeEnd > win.end) rangeEnd = win.end;
  if (rangeStart >= rangeEnd) return [];
  const db = await getDb();
  const members = await bookableMembers(club, year);
  if (!members.length) return [];
  const memberIds = members.map((m) => m.id);
  const startKey = toDateKey(rangeStart, tz);
  const endKey = toDateKey(rangeEnd, tz);

  const [rules, exceptions, booked] = await Promise.all([
    db.query.availabilityRules.findMany({ where: inArray(schema.availabilityRules.memberId, memberIds) }),
    db.query.availabilityExceptions.findMany({
      where: and(
        inArray(schema.availabilityExceptions.memberId, memberIds),
        gte(schema.availabilityExceptions.date, startKey),
        lt(schema.availabilityExceptions.date, endKey),
      ),
    }),
    db.query.bookings.findMany({
      where: and(
        inArray(schema.bookings.memberId, memberIds),
        eq(schema.bookings.status, "confirmed"),
        gte(schema.bookings.startsAt, rangeStart.toJSDate()),
        lt(schema.bookings.startsAt, rangeEnd.toJSDate()),
      ),
      columns: { memberId: true, startsAt: true, endsAt: true },
    }),
  ]);

  const busyByMember = new Map<string, BusyInterval[]>();
  await Promise.all(
    members.map(async (m) => {
      if (!m.checkGoogleBusy || !m.googleRefreshToken || m.googleTokenError) return busyByMember.set(m.id, []);
      try {
        busyByMember.set(m.id, await freeBusy(m.googleRefreshToken, rangeStart.toJSDate(), rangeEnd.toJSDate(), tz));
      } catch (err) {
        busyByMember.set(m.id, []);
        if (err instanceof GoogleAuthError) await markGoogleDisconnected(m.id, err.message).catch(() => {});
      }
    }),
  );

  // A host's existing chats (including ones logged by hand at odd times) block overlapping slots.
  const bookedByMember = new Map<string, BusyInterval[]>();
  for (const b of booked) {
    if (!bookedByMember.has(b.memberId)) bookedByMember.set(b.memberId, []);
    bookedByMember.get(b.memberId)!.push({ start: b.startsAt, end: b.endsAt });
  }
  const earliest = now(tz).plus({ minutes: club.minLeadMinutes });

  // Index rules and exceptions
  const rulesBy = new Map<string, Map<number, string | null>>(); // memberId|weekday -> startMin -> mode
  for (const r of rules) {
    const k = `${r.memberId}|${r.weekday}`;
    if (!rulesBy.has(k)) rulesBy.set(k, new Map());
    rulesBy.get(k)!.set(r.startMin, r.mode);
  }
  const excBy = new Map<string, typeof exceptions>(); // memberId|date -> exceptions
  for (const e of exceptions) {
    const k = `${e.memberId}|${e.date}`;
    if (!excBy.has(k)) excBy.set(k, []);
    excBy.get(k)!.push(e);
  }

  const slots = new Map<number, OpenSlot>();
  for (let day = rangeStart.startOf("day"); day < rangeEnd; day = day.plus({ days: 1 })) {
    const dateKey = toDateKey(day, tz);
    const wd = weekdayIndex(day, tz);
    for (const m of members) {
      const daySlots = new Map(rulesBy.get(`${m.id}|${wd}`) ?? []);
      for (const e of excBy.get(`${m.id}|${dateKey}`) ?? []) {
        if (e.kind === "block") daySlots.delete(e.startMin);
        else daySlots.set(e.startMin, e.mode);
      }
      for (const [startMin, modeOverride] of daySlots) {
        const start = slotInstant(dateKey, startMin, tz);
        if (start < earliest || start < rangeStart || start >= rangeEnd) continue;
        const startDate = start.toJSDate();
        const endDate = start.plus({ minutes: club.slotMinutes }).toJSDate();
        if (overlapsBusy(startDate, endDate, bookedByMember.get(m.id) ?? [])) continue;
        if (overlapsBusy(startDate, endDate, busyByMember.get(m.id) ?? [])) continue;
        const t = startDate.getTime();
        if (!slots.has(t)) slots.set(t, { startsAt: startDate, dateKey, startMin, candidates: [] });
        slots.get(t)!.candidates.push({ memberId: m.id, mode: effectiveMode(m, modeOverride) });
      }
    }
  }
  return [...slots.values()].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
}

/** Fresh candidate list for one exact slot start. */
export async function candidatesForSlot(club: Club, startsAt: Date, year?: string): Promise<Candidate[]> {
  const start = DateTime.fromJSDate(startsAt, { zone: club.timezone });
  const slots = await computeOpenSlots(club, start, start.plus({ minutes: club.slotMinutes }), year);
  return slots.find((s) => s.startsAt.getTime() === startsAt.getTime())?.candidates ?? [];
}
