import {
  pgTable,
  text,
  integer,
  boolean,
  timestamp,
  jsonb,
  uniqueIndex,
  index,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { DEFAULT_CLASS_YEARS, type ClassYearDef } from "@/lib/config";

// One row per club. Every club runs its own isolated coffee chat system (members, availability,
// bookings, feedback, settings). The club with slug DEFAULT_CLUB_SLUG ("ali") is served at the root URLs.
export const organizations = pgTable("organizations", {
  id: text("id").primaryKey(),
  slug: text("slug").notNull().unique(), // URL segment: /c/<slug>
  name: text("name").notNull(), // short name shown everywhere, e.g. "ALI"
  tagline: text("tagline").notNull().default(""), // optional heading override on the booking page
  blurb: text("blurb").notNull().default(""), // optional extra paragraph on the booking page
  timezone: text("timezone").notNull().default("America/New_York"), // IANA zone all scheduling is done in
  slotMinutes: integer("slot_minutes").notNull().default(30),
  dayStartHour: integer("day_start_hour").notNull().default(8), // availability grid spans these hours (24h)
  dayEndHour: integer("day_end_hour").notNull().default(22),
  windowStart: text("window_start").notNull(), // YYYY-MM-DD inclusive; students cannot book outside the window
  windowEnd: text("window_end").notNull(),
  minLeadMinutes: integer("min_lead_minutes").notNull().default(60),
  maxActiveBookingsPerStudent: integer("max_active_bookings").notNull().default(1),
  classYears: jsonb("class_years").$type<ClassYearDef[]>().notNull().default(DEFAULT_CLASS_YEARS),
  active: boolean("active").notNull().default(true), // inactive => public booking page is closed
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const members = pgTable(
  "members",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    name: text("name").notNull().default(""),
    title: text("title").notNull().default(""), // e.g. "President", "VP of Events"
    bio: text("bio").notNull().default(""),
    image: text("image"),
    isAdmin: boolean("is_admin").notNull().default(false),
    active: boolean("active").notNull().default(true),
    // Meeting defaults
    defaultMode: text("default_mode").notNull().default("in_person"), // in_person | virtual
    location: text("location").notNull().default(""), // for in-person
    virtualLink: text("virtual_link").notNull().default(""), // Zoom etc. Empty => auto Google Meet
    checkGoogleBusy: boolean("check_google_busy").notNull().default(true),
    // Comma-separated class-year ids (from the club's classYears) this member will chat with.
    acceptedYears: text("accepted_years").notNull().default("freshman,sophomore,junior,senior"),
    // Google OAuth. The same person on two boards has two rows; the token is copied to both on sign-in.
    googleRefreshToken: text("google_refresh_token"),
    googleConnectedAt: timestamp("google_connected_at", { withTimezone: true }),
    googleTokenError: text("google_token_error"), // set when Google refuses to refresh the token; cleared on next sign-in
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  // An email is unique within a club, but the same person may sit on several boards.
  (t) => [uniqueIndex("members_org_email").on(t.orgId, t.email)],
);

// Weekly recurring slots. weekday: 0=Mon ... 6=Sun. startMin: minutes after midnight in the club timezone.
export const availabilityRules = pgTable(
  "availability_rules",
  {
    id: text("id").primaryKey(),
    memberId: text("member_id").notNull().references(() => members.id, { onDelete: "cascade" }),
    weekday: integer("weekday").notNull(),
    startMin: integer("start_min").notNull(),
    mode: text("mode"), // null => member default
  },
  (t) => [uniqueIndex("rules_member_slot").on(t.memberId, t.weekday, t.startMin)],
);

// Per-date overrides. kind: 'block' removes a recurring slot; 'open' adds a one-off slot.
export const availabilityExceptions = pgTable(
  "availability_exceptions",
  {
    id: text("id").primaryKey(),
    memberId: text("member_id").notNull().references(() => members.id, { onDelete: "cascade" }),
    date: text("date").notNull(), // YYYY-MM-DD in the club timezone
    startMin: integer("start_min").notNull(),
    kind: text("kind").notNull(), // block | open
    mode: text("mode"),
  },
  (t) => [uniqueIndex("exceptions_member_slot").on(t.memberId, t.date, t.startMin)],
);

export const bookings = pgTable(
  "bookings",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    memberId: text("member_id").notNull().references(() => members.id, { onDelete: "cascade" }),
    studentName: text("student_name").notNull(),
    studentEmail: text("student_email").notNull(),
    studentNotes: text("student_notes").notNull().default(""),
    studentYear: text("student_year").notNull().default(""),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    mode: text("mode").notNull(), // in_person | virtual
    location: text("location").notNull().default(""), // address or meeting link
    status: text("status").notNull().default("confirmed"), // confirmed | cancelled
    source: text("source").notNull().default("web"), // web (booked by a student) | manual (logged by the host afterwards)
    googleEventId: text("google_event_id"),
    calendarError: text("calendar_error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  },
  (t) => [
    // A member can only hold one confirmed booking per start time.
    uniqueIndex("bookings_member_start_confirmed")
      .on(t.memberId, t.startsAt)
      .where(sql`${t.status} = 'confirmed'`),
    index("bookings_student_email").on(t.studentEmail),
    index("bookings_starts_at").on(t.startsAt),
    index("bookings_org").on(t.orgId),
  ],
);

// One feedback entry per booking, written by the host after the chat.
export const feedback = pgTable(
  "feedback",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    bookingId: text("booking_id").notNull().references(() => bookings.id, { onDelete: "cascade" }),
    memberId: text("member_id").notNull().references(() => members.id, { onDelete: "cascade" }),
    attended: boolean("attended").notNull().default(true),
    program: text("program").notNull().default(""),
    rating: integer("rating"), // 1-5 fit rating; null if no-show
    notes: text("notes").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("feedback_booking").on(t.bookingId), index("feedback_org").on(t.orgId)],
);

export type Organization = typeof organizations.$inferSelect;
export type Member = typeof members.$inferSelect;
export type Feedback = typeof feedback.$inferSelect;
export type AvailabilityRule = typeof availabilityRules.$inferSelect;
export type AvailabilityException = typeof availabilityExceptions.$inferSelect;
export type Booking = typeof bookings.$inferSelect;
