// App-wide constants. Per-club settings (name, booking window, slot length, timezone, class years, …)
// live on the `organizations` table and are edited by each club's admin; see src/lib/club.ts.

/** The club served at the root URLs (`/`, `/member`, `/admin`). Every other club lives under `/c/<slug>`. */
export const DEFAULT_CLUB_SLUG = process.env.DEFAULT_CLUB_SLUG?.trim().toLowerCase() || "ali";

export const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

export type MeetingMode = "in_person" | "virtual";

export type ClassYearDef = { id: string; label: string };

/** Class years a brand-new club starts with. Each club can edit its own list. */
export const DEFAULT_CLASS_YEARS: ClassYearDef[] = [
  { id: "freshman", label: "Freshman" },
  { id: "sophomore", label: "Sophomore" },
  { id: "junior", label: "Junior" },
  { id: "senior", label: "Senior" },
];

export const SLOT_MINUTE_OPTIONS = [15, 20, 30, 45, 60] as const;

/** Defaults applied when the super-admin creates a club. The club's admin can change all of them. */
export const NEW_CLUB_DEFAULTS = {
  timezone: "America/New_York",
  slotMinutes: 30,
  dayStartHour: 8,
  dayEndHour: 22,
  minLeadMinutes: 60,
  maxActiveBookingsPerStudent: 1,
};

/**
 * The serialisable slice of a club that pages and client components need to render dates, grids and labels.
 * Built from the `organizations` row by `clubSettings()` in src/lib/club.ts.
 */
export type ClubSettings = {
  slug: string;
  name: string;
  /** "" for the default club (root URLs), otherwise "/c/<slug>". Prefix for every in-app link. */
  basePath: string;
  timezone: string;
  slotMinutes: number;
  dayStartHour: number;
  dayEndHour: number;
  /** YYYY-MM-DD, inclusive, in the club timezone. */
  windowStart: string;
  windowEnd: string;
  classYears: ClassYearDef[];
};

export const yearLabel = (years: ClassYearDef[], id: string) => years.find((y) => y.id === id)?.label ?? id;
export const isClassYear = (years: ClassYearDef[], v: unknown): v is string => typeof v === "string" && years.some((y) => y.id === v);

/** URL-safe identifier from free text: "First-Year Students" -> "first-year-students". */
export function slugify(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

export const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;
