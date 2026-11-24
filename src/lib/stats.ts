import type { Booking, Feedback } from "@/db/schema";

export type HostStats = { done: number; upcoming: number; noShows: number; feedbackPending: number };

/** Per-host chat counts from confirmed bookings and their feedback. A past chat counts as done unless marked no-show. */
export function hostStats(bookings: Pick<Booking, "id" | "memberId" | "endsAt" | "status">[], feedback: Pick<Feedback, "bookingId" | "attended">[]): Map<string, HostStats> {
  const fbByBooking = new Map(feedback.map((f) => [f.bookingId, f]));
  const now = Date.now();
  const out = new Map<string, HostStats>();
  for (const b of bookings) {
    if (b.status !== "confirmed") continue;
    const s = out.get(b.memberId) ?? { done: 0, upcoming: 0, noShows: 0, feedbackPending: 0 };
    if (b.endsAt.getTime() > now) s.upcoming++;
    else {
      const f = fbByBooking.get(b.id);
      if (f && !f.attended) s.noShows++;
      else s.done++;
      if (!f) s.feedbackPending++;
    }
    out.set(b.memberId, s);
  }
  return out;
}

export const emptyStats: HostStats = { done: 0, upcoming: 0, noShows: 0, feedbackPending: 0 };

export type ClubStats = {
  /** Confirmed bookings made by students on the site. */
  confirmedWeb: number;
  /** Confirmed chats logged by hosts after the fact. */
  confirmedManual: number;
  cancelled: number;
  /** Confirmed chats whose feedback says the student did not show up. */
  noShows: number;
  /** Distinct student emails across confirmed bookings (blank emails on manual logs are ignored). */
  uniqueStudents: number;
  /** Confirmed chats whose end time is still ahead. */
  upcoming: number;
  /** Confirmed past chats not marked as no-shows. */
  completed: number;
  feedbackPending: number;
};

/** Whole-club totals for the admin stats view. Pass every booking of the club (any status) and all its feedback. */
export function clubStats(bookings: Pick<Booking, "id" | "status" | "source" | "studentEmail" | "endsAt">[], feedback: Pick<Feedback, "bookingId" | "attended">[]): ClubStats {
  const fbByBooking = new Map(feedback.map((f) => [f.bookingId, f]));
  const now = Date.now();
  const s: ClubStats = { confirmedWeb: 0, confirmedManual: 0, cancelled: 0, noShows: 0, uniqueStudents: 0, upcoming: 0, completed: 0, feedbackPending: 0 };
  const students = new Set<string>();
  for (const b of bookings) {
    if (b.status === "cancelled") {
      s.cancelled++;
      continue;
    }
    if (b.status !== "confirmed") continue;
    if (b.source === "manual") s.confirmedManual++;
    else s.confirmedWeb++;
    if (b.studentEmail) students.add(b.studentEmail.toLowerCase());
    if (b.endsAt.getTime() > now) {
      s.upcoming++;
      continue;
    }
    const f = fbByBooking.get(b.id);
    if (f && !f.attended) s.noShows++;
    else s.completed++;
    if (!f) s.feedbackPending++;
  }
  s.uniqueStudents = students.size;
  return s;
}
