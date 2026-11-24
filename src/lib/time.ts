import { DateTime } from "luxon";
import type { ClubSettings } from "./config";

type Zoned = Pick<ClubSettings, "timezone">;
type GridSettings = Pick<ClubSettings, "dayStartHour" | "dayEndHour" | "slotMinutes">;
type WindowSettings = Pick<ClubSettings, "timezone" | "windowStart" | "windowEnd">;

export const now = (tz: string) => DateTime.now().setZone(tz);

/** 'YYYY-MM-DD' for a DateTime in the club timezone. */
export const toDateKey = (dt: DateTime, tz: string) => dt.setZone(tz).toISODate()!;

/** Luxon weekday is 1=Mon..7=Sun; we use 0=Mon..6=Sun. */
export const weekdayIndex = (dt: DateTime, tz: string) => dt.setZone(tz).weekday - 1;

/** Build an instant from a date key + minutes-after-midnight in the club timezone. */
export function slotInstant(dateKey: string, startMin: number, tz: string): DateTime {
  return DateTime.fromISO(dateKey, { zone: tz }).plus({ minutes: startMin });
}

export function minutesLabel(startMin: number): string {
  const h = Math.floor(startMin / 60);
  const m = startMin % 60;
  const suffix = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return m === 0 ? `${h12} ${suffix}` : `${h12}:${String(m).padStart(2, "0")} ${suffix}`;
}

export function slotRangeLabel(startMin: number, slotMinutes: number): string {
  return `${minutesLabel(startMin)} – ${minutesLabel(startMin + slotMinutes)}`;
}

/** All slot start minutes in a day for this club's grid hours and slot length. */
export function daySlotStarts(s: GridSettings): number[] {
  const out: number[] = [];
  for (let m = s.dayStartHour * 60; m < s.dayEndHour * 60; m += s.slotMinutes) out.push(m);
  return out;
}

const toDT = (dt: DateTime | Date) => (dt instanceof Date ? DateTime.fromJSDate(dt) : dt);

export function fmtDateLong(dt: DateTime | Date, tz: string): string {
  return toDT(dt).setZone(tz).toFormat("cccc, LLLL d");
}

export function fmtTime(dt: DateTime | Date, tz: string): string {
  return toDT(dt).setZone(tz).toFormat("h:mm a");
}

export function fmtDateTime(dt: DateTime | Date, tz: string): string {
  return toDT(dt).setZone(tz).toFormat("ccc, LLL d 'at' h:mm a");
}

/** Short zone name ("EDT", "PST") for the club zone at the given instant (now by default). */
export function tzAbbrev(tz: string, dt?: DateTime | Date): string {
  const d = dt ? toDT(dt) : DateTime.now();
  return d.setZone(tz).toFormat("ZZZZ");
}

/** The bookable window: [start, end) as instants in the club timezone. */
export function bookingWindow(s: WindowSettings): { start: DateTime; end: DateTime } {
  return {
    start: DateTime.fromISO(s.windowStart, { zone: s.timezone }).startOf("day"),
    end: DateTime.fromISO(s.windowEnd, { zone: s.timezone }).startOf("day").plus({ days: 1 }),
  };
}

export function fmtWindow(s: WindowSettings): string {
  const { start, end } = bookingWindow(s);
  const last = end.minus({ days: 1 });
  const sameMonth = start.month === last.month && start.year === last.year;
  return sameMonth ? `${start.toFormat("LLLL d")}–${last.toFormat("d")}` : `${start.toFormat("LLL d")} – ${last.toFormat("LLL d")}`;
}

export const isValidTimezone = (tz: string) => {
  try {
    return Intl.supportedValuesOf("timeZone").includes(tz) || DateTime.now().setZone(tz).isValid;
  } catch {
    return false;
  }
};

export { type Zoned };
