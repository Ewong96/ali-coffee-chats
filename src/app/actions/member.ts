"use server";

import { randomUUID } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { DateTime } from "luxon";
import { currentClubAdmin, currentMember } from "@/auth";
import { getDb, schema } from "@/db";
import type { Booking, Member } from "@/db/schema";
import { clubPaths, clubYearIds, getClubBySlug, type Club } from "@/lib/club";
import { isClassYear } from "@/lib/config";
import { deleteEvent } from "@/lib/google";
import { syncBookingToCalendar } from "@/lib/calendarSync";

export type RuleInput = { weekday: number; startMin: number; mode: "in_person" | "virtual" | null };
type Result = { ok: boolean; error?: string };

function validSlot(club: Club, weekday: number, startMin: number) {
  return (
    Number.isInteger(weekday) && weekday >= 0 && weekday <= 6 &&
    Number.isInteger(startMin) && startMin >= club.dayStartHour * 60 && startMin < club.dayEndHour * 60 && startMin % club.slotMinutes === 0
  );
}
const modeOrNull = (m: unknown) => (m === "in_person" || m === "virtual" ? m : null);

/** The club and the signed-in member of that club. Throws otherwise. */
async function requireMember(slug: string): Promise<{ club: Club; me: Member }> {
  const club = await getClubBySlug(slug);
  if (!club) throw new Error("Unknown club");
  const me = await currentMember(club);
  if (!me) throw new Error("Not signed in");
  return { club, me };
}

/**
 * A booking of this club that the caller may manage: their own, or any if they are a club admin
 * (or super-admin). Bookings of other clubs are invisible.
 */
async function manageableBooking(slug: string, bookingId: string): Promise<{ club: Club; me: Member | null; booking: Booking } | null> {
  const club = await getClubBySlug(slug);
  if (!club) return null;
  const db = await getDb();
  const booking = await db.query.bookings.findFirst({ where: and(eq(schema.bookings.id, bookingId), eq(schema.bookings.orgId, club.id)) });
  if (!booking) return null;
  const me = await currentMember(club);
  if (me && booking.memberId === me.id) return { club, me, booking };
  const admin = await currentClubAdmin(club);
  if (admin) return { club, me, booking };
  return null;
}

function revalidateClub(club: Club) {
  for (const p of clubPaths(club)) revalidatePath(p);
}

export async function saveRules(slug: string, rules: RuleInput[]): Promise<Result> {
  const { club, me } = await requireMember(slug);
  const db = await getDb();
  const clean = rules.filter((r) => validSlot(club, r.weekday, r.startMin));
  await db.transaction(async (tx) => {
    await tx.delete(schema.availabilityRules).where(eq(schema.availabilityRules.memberId, me.id));
    if (clean.length) {
      await tx.insert(schema.availabilityRules).values(
        clean.map((r) => ({ id: randomUUID(), memberId: me.id, weekday: r.weekday, startMin: r.startMin, mode: modeOrNull(r.mode) })),
      );
    }
  });
  revalidateClub(club);
  return { ok: true };
}

export async function saveProfile(slug: string, form: FormData): Promise<Result> {
  const { club, me } = await requireMember(slug);
  const db = await getDb();
  const s = (k: string, max = 200) => String(form.get(k) ?? "").trim().slice(0, max);
  const defaultMode = form.get("defaultMode") === "virtual" ? "virtual" : "in_person";
  const chosen = form.getAll("years").map(String);
  const years = clubYearIds(club).filter((y) => chosen.includes(y));
  if (!years.length) return { ok: false, error: "Pick at least one class year you'll chat with." };
  await db
    .update(schema.members)
    .set({
      name: s("name", 100),
      title: s("title", 100),
      bio: s("bio", 500),
      defaultMode,
      location: s("location", 300),
      virtualLink: s("virtualLink", 500),
      checkGoogleBusy: form.get("checkGoogleBusy") === "on",
      acceptedYears: years.join(","),
    })
    .where(eq(schema.members.id, me.id));
  revalidateClub(club);
  return { ok: true };
}

/** kind = null clears the exception for that date/slot. */
export async function setException(slug: string, date: string, startMin: number, kind: "block" | "open" | null, mode: "in_person" | "virtual" | null = null): Promise<Result> {
  const { club, me } = await requireMember(slug);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !validSlot(club, 0, startMin)) throw new Error("Invalid slot");
  const db = await getDb();
  const where = and(eq(schema.availabilityExceptions.memberId, me.id), eq(schema.availabilityExceptions.date, date), eq(schema.availabilityExceptions.startMin, startMin));
  await db.delete(schema.availabilityExceptions).where(where);
  if (kind) {
    await db.insert(schema.availabilityExceptions).values({ id: randomUUID(), memberId: me.id, date, startMin, kind, mode: modeOrNull(mode) });
  }
  revalidateClub(club);
  return { ok: true };
}

export async function cancelBooking(slug: string, id: string): Promise<Result> {
  const found = await manageableBooking(slug, id);
  if (!found) return { ok: false, error: "Not found" };
  const { club, me, booking: b } = found;
  if (b.status !== "confirmed") return { ok: true };
  const db = await getDb();
  const host = me && b.memberId === me.id ? me : await db.query.members.findFirst({ where: eq(schema.members.id, b.memberId) });
  if (b.googleEventId && host?.googleRefreshToken) {
    try {
      await deleteEvent(host.googleRefreshToken, b.googleEventId);
    } catch (err) {
      console.error("deleteEvent failed", err);
      return { ok: false, error: "Could not remove the calendar event. Try again, or delete it from Google Calendar directly." };
    }
  }
  await db.update(schema.bookings).set({ status: "cancelled", cancelledAt: new Date() }).where(eq(schema.bookings.id, id));
  revalidateClub(club);
  return { ok: true };
}

export type FeedbackInput = { attended: boolean; program: string; rating: number | null; notes: string };

export async function saveFeedback(slug: string, bookingId: string, input: FeedbackInput): Promise<Result> {
  const found = await manageableBooking(slug, bookingId);
  if (!found) return { ok: false, error: "Not found" };
  const { club, booking: b } = found;
  const attended = !!input.attended;
  const rating = attended && Number.isInteger(input.rating) && input.rating! >= 1 && input.rating! <= 5 ? input.rating : null;
  if (attended && rating === null) return { ok: false, error: "Please give a 1–5 fit rating." };
  const values = {
    attended,
    program: String(input.program ?? "").trim().slice(0, 200),
    rating,
    notes: String(input.notes ?? "").trim().slice(0, 4000),
    updatedAt: new Date(),
  };
  const db = await getDb();
  const existing = await db.query.feedback.findFirst({ where: eq(schema.feedback.bookingId, bookingId) });
  if (existing) {
    await db.update(schema.feedback).set(values).where(eq(schema.feedback.id, existing.id));
  } else {
    await db.insert(schema.feedback).values({ id: randomUUID(), orgId: club.id, bookingId, memberId: b.memberId, ...values });
  }
  revalidateClub(club);
  return { ok: true };
}

export type ManualChatInput = {
  studentName: string;
  studentEmail: string;
  studentYear: string;
  date: string; // YYYY-MM-DD in the club timezone
  time: string; // HH:mm
  feedback: FeedbackInput;
};

/** Record a chat that happened outside the app (e.g. arranged over text) together with its feedback. */
export async function logManualChat(slug: string, input: ManualChatInput): Promise<Result> {
  const { club, me } = await requireMember(slug);
  const name = String(input.studentName ?? "").trim().slice(0, 100);
  const email = String(input.studentEmail ?? "").trim().toLowerCase().slice(0, 200);
  if (!name) return { ok: false, error: "Enter the student's name." };
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, error: "That email doesn't look right." };
  const year = isClassYear(club.classYears, input.studentYear) ? input.studentYear : "";
  const time = /^\d{2}:\d{2}$/.test(input.time ?? "") ? input.time : "12:00";
  const start = DateTime.fromISO(`${input.date}T${time}`, { zone: club.timezone });
  if (!start.isValid) return { ok: false, error: "Pick the date of the chat." };
  if (start > DateTime.now()) return { ok: false, error: "The chat date must be in the past." };
  const attended = !!input.feedback?.attended;
  const rating = attended && Number.isInteger(input.feedback?.rating) && input.feedback.rating! >= 1 && input.feedback.rating! <= 5 ? input.feedback.rating : null;
  if (attended && rating === null) return { ok: false, error: "Please give a 1–5 fit rating." };

  const db = await getDb();
  const bookingId = randomUUID();
  try {
    await db.insert(schema.bookings).values({
      id: bookingId,
      orgId: club.id,
      memberId: me.id,
      studentName: name,
      studentEmail: email,
      studentNotes: "",
      studentYear: year,
      startsAt: start.toJSDate(),
      endsAt: start.plus({ minutes: club.slotMinutes }).toJSDate(),
      mode: "in_person",
      location: "",
      status: "confirmed",
      source: "manual",
    });
  } catch {
    return { ok: false, error: "You already have a chat logged at that exact time. Adjust the time by a few minutes." };
  }
  await db.insert(schema.feedback).values({
    id: randomUUID(),
    orgId: club.id,
    bookingId,
    memberId: me.id,
    attended,
    program: String(input.feedback?.program ?? "").trim().slice(0, 200),
    rating,
    notes: String(input.feedback?.notes ?? "").trim().slice(0, 4000),
  });
  revalidateClub(club);
  return { ok: true };
}

/** Try again to create the calendar event for a booking whose invite failed. */
export async function retryCalendarInvite(slug: string, bookingId: string): Promise<Result> {
  const found = await manageableBooking(slug, bookingId);
  if (!found) return { ok: false, error: "Not found" };
  const { club, me, booking: b } = found;
  if (b.status !== "confirmed") return { ok: false, error: "This chat was cancelled." };
  const db = await getDb();
  const host = me && b.memberId === me.id ? me : await db.query.members.findFirst({ where: eq(schema.members.id, b.memberId) });
  if (!host) return { ok: false, error: "Host not found" };
  const res = await syncBookingToCalendar(club, b, host);
  revalidateClub(club);
  return res.ok ? { ok: true } : { ok: false, error: res.error };
}

/** Retry every failed upcoming invite for the signed-in member. Returns counts. */
export async function retryAllCalendarInvites(slug: string): Promise<{ ok: boolean; sent: number; failed: number; error?: string }> {
  const { club, me } = await requireMember(slug);
  const db = await getDb();
  const failed = await db.query.bookings.findMany({
    where: and(eq(schema.bookings.memberId, me.id), eq(schema.bookings.status, "confirmed"), isNull(schema.bookings.googleEventId)),
  });
  let sent = 0;
  let bad = 0;
  for (const b of failed) {
    if (b.endsAt < new Date() || b.source === "manual") continue;
    const res = await syncBookingToCalendar(club, b, me);
    if (res.ok) sent++;
    else bad++;
  }
  revalidateClub(club);
  return { ok: bad === 0, sent, failed: bad, error: bad ? "Some invites still failed. If you just reconnected Google, reload and try again." : undefined };
}
